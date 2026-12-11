"""Build ATAC condition tracks and optional WGBS BigWig exports for Dec23."""

import argparse
from concurrent.futures import ProcessPoolExecutor
from itertools import groupby
from pathlib import Path
import os
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
import pyBigWig

from prepare_genome_browser import ATAC, OUT, SAMPLES, bigbed
from prepare_wgbs import INPUT

CONDITIONS = tuple(sample[:-2] for sample in SAMPLES[::2])


def wgbs_calls(path, order):
    with path.open() as handle:
        next(handle)
        previous = (-1, 0)
        for line in handle:
            chrom, start, end, _, methylated, unmethylated = line.split()
            if chrom == "lambda":
                continue
            rank = order[chrom]
            start, end = int(start), int(end)
            methylated, unmethylated = int(methylated), int(unmethylated)
            if (rank, start) < previous or not (start < end and methylated >= 0 and unmethylated >= 0):
                raise ValueError(f"{path.name}: invalid CpG at {chrom}:{start}-{end}")
            previous = (rank, end)
            if methylated + unmethylated:
                yield (rank, start, end), methylated / (methylated + unmethylated)


def shared_cpg(first, second):
    left, right = next(first, None), next(second, None)
    while left is not None and right is not None:
        if left[0] == right[0]:
            (rank, start, end), fraction = left
            yield rank, start, end, (fraction + right[1]) / 2
        if left[0] <= right[0]:
            advance_right = left[0] == right[0]
            left = next(first, None)
            if advance_right:
                right = next(second, None)
        else:
            right = next(second, None)


def write_wgbs(condition, sizes):
    names = list(sizes)
    order = {chrom: rank for rank, chrom in enumerate(names)}
    first, second = (
        wgbs_calls(INPUT / f"WGBS_{condition}_{replicate}_CpG.bedGraph", order)
        for replicate in (1, 2)
    )
    filename = f"WGBS_{condition}_mean_CpG.bw"
    count = 0
    with TemporaryDirectory(dir=OUT) as directory:
        path = Path(directory) / filename
        with pyBigWig.open(str(path), "w") as bw:
            bw.addHeader(list(sizes.items()))
            for rank, rows in groupby(shared_cpg(first, second), key=lambda row: row[0]):
                chrom = names[rank]
                starts, ends, values = [], [], []
                for _, start, end, value in rows:
                    if not 0 <= start < end <= sizes[chrom]:
                        raise ValueError(f"Invalid Dec23 interval {chrom}:{start}-{end}")
                    starts.append(start)
                    ends.append(end)
                    values.append(value)
                    count += 1
                bw.addEntries([chrom] * len(starts), starts, ends=ends, values=values, validate=False)
        if not count:
            raise ValueError(f"{condition}: no shared CpG calls")
        path.replace(OUT / filename)
    print(f"{filename}: {count:,} shared CpGs", flush=True)


def mean_coverage(first, second):
    tracks = [np.asarray(intervals) for intervals in (first, second) if intervals]
    if not tracks:
        return [], [], []
    boundaries = np.unique(np.concatenate([rows[:, :2].ravel() for rows in tracks]))
    starts, ends = boundaries[:-1], boundaries[1:]
    values = np.zeros(len(starts))
    measured = np.zeros(len(starts), dtype=bool)
    for rows in tracks:
        indices = np.searchsorted(rows[:, 1], starts, side="right")
        in_bounds = indices < len(rows)
        positions = np.flatnonzero(in_bounds)
        indices = indices[in_bounds]
        covered = starts[positions] >= rows[indices, 0]
        values[positions[covered]] += rows[indices[covered], 2] / 2
        measured[positions[covered]] = True
    return starts[measured].astype(int).tolist(), ends[measured].astype(int).tolist(), values[measured].tolist()


def union_peaks(path):
    intervals = {}
    text = subprocess.check_output(["bigBedToBed", path, "stdout"], text=True)
    for line in text.splitlines():
        chrom, start, end, *_ = line.split("\t")
        intervals.setdefault(chrom, []).append((int(start), int(end)))
    for chrom, peaks in intervals.items():
        merged = []
        for start, end in sorted(peaks):
            if merged and start <= merged[-1][1]:
                merged[-1] = merged[-1][0], max(end, merged[-1][1])
            else:
                merged.append((start, end))
        intervals[chrom] = merged
    return intervals


def overlapping_peaks(first, second):
    left, right = iter(first), iter(second)
    a, b = next(left, None), next(right, None)
    while a is not None and b is not None:
        start, end = max(a[0], b[0]), min(a[1], b[1])
        if start < end:
            yield start, end
        advance_left, advance_right = a[1] <= b[1], b[1] <= a[1]
        if advance_left:
            a = next(left, None)
        if advance_right:
            b = next(right, None)


def write_atac(condition, sizes):
    prefix = f"ATAC_{condition}"
    names = (f"{prefix}_1", f"{prefix}_2")
    external_signal = os.environ.get("VITE_ATAC_BASE_URL")
    with TemporaryDirectory(dir=OUT) as directory:
        staging = Path(directory)
        signal = staging / f"{prefix}_mean.bw"
        if not external_signal:
            with (
                pyBigWig.open(str(ATAC / f"{names[0]}.bw")) as first,
                pyBigWig.open(str(ATAC / f"{names[1]}.bw")) as second,
                pyBigWig.open(str(signal), "w") as dest,
            ):
                lengths = [bw.chroms() for bw in (first, second)]
                for contigs in lengths:
                    if any(sizes.get(chrom) != size for chrom, size in contigs.items()):
                        raise ValueError(f"{condition}: ATAC BigWig does not match Dec23")
                dest.addHeader(list(sizes.items()))
                for chrom in sizes:
                    a = first.intervals(chrom) if chrom in lengths[0] else None
                    b = second.intervals(chrom) if chrom in lengths[1] else None
                    starts, ends, values = mean_coverage(a, b)
                    if starts:
                        dest.addEntries([chrom] * len(starts), starts, ends=ends, values=values)
        first, second = (union_peaks(OUT / f"{name}.bb") for name in names)
        bed = staging / "overlap.bed"
        with bed.open("w") as handle:
            for chrom in first.keys() & second.keys():
                for start, end in overlapping_peaks(first[chrom], second[chrom]):
                    handle.write(f"{chrom}\t{start}\t{end}\tShared peak\n")
        peaks = staging / f"{prefix}_shared.bb"
        bigbed(bed, peaks, OUT / "chrom.sizes", "bed4")
        if signal.exists():
            signal.replace(OUT / signal.name)
        peaks.replace(OUT / peaks.name)
    print(f"{prefix}: prepared shared peaks" + (" and RPGC mean" if not external_signal else ""), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--atac-only", action="store_true", help="Skip optional WGBS BigWig exports")
    args = parser.parse_args()
    sizes = {chrom: int(length) for chrom, length in map(str.split, (OUT / "chrom.sizes").read_text().splitlines())}
    with ProcessPoolExecutor(max_workers=4) as pool:
        jobs = [pool.submit(write_atac, condition, sizes) for condition in CONDITIONS]
        if not args.atac_only and not os.environ.get("VITE_WGBS_BASE_URL"):
            jobs.extend(pool.submit(write_wgbs, condition, sizes) for condition in (*CONDITIONS, "PN"))
        for job in jobs:
            job.result()


if __name__ == "__main__":
    main()
