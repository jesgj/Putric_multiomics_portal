"""Build ATAC condition tracks and optional WGBS BigWig exports for Dec23.

Outputs are reusable. A manifest at
``.tools/genome-browser/.condition-manifest.json`` records the source
fingerprints and output sizes/SHA-256 digests for the shared peak BigBeds,
ATAC mean BigWigs, and WGBS mean BigWigs. Existing outputs with no manifest
entry are adopted when they are newer than their inputs and pass a structural
validation. Use ``--force`` to rebuild everything. ``--atac-only`` skips WGBS
generation; WGBS generation is also skipped when ``VITE_WGBS_BASE_URL`` is set.
"""

import argparse
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from itertools import groupby
import json
from pathlib import Path
import os
import subprocess
from tempfile import NamedTemporaryFile, TemporaryDirectory
from datetime import datetime, timezone

import numpy as np
import pyBigWig

from prepare_genome_browser import ATAC, OUT, SAMPLES, bigbed
from prepare_wgbs import INPUT

CONDITIONS = tuple(sample[:-2] for sample in SAMPLES[::2])
CONDITION_MANIFEST = OUT / ".condition-manifest.json"
CONDITION_MANIFEST_VERSION = 1
CONDITION_SCRIPT_VERSION = 2
BIGBED_MAGIC = bytes.fromhex("ebf28987")


def wgbs_calls(path, order):
    with path.open() as handle:
        next(handle)
        previous = (-1, 0)
        for line in handle:
            fields = line.split()
            if len(fields) < 6:
                raise ValueError(
                    f"{path.name}: expected at least 6 columns, "
                    f"found {len(fields)}"
                )
            chrom, start, end, _, methylated, unmethylated = fields[:6]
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


def _sha256(path):
    digest = sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _fingerprint(path):
    path = Path(path)
    return {
        "path": str(path),
        "size": path.stat().st_size,
        "sha256": _sha256(path),
    }


def _fingerprints(paths):
    return [_fingerprint(path) for path in paths]


def _fingerprints_match(recorded, paths):
    if not isinstance(recorded, list) or len(recorded) != len(paths):
        return False
    try:
        expected = _fingerprints(paths)
    except OSError:
        return False
    for old, new in zip(recorded, expected, strict=True):
        if not isinstance(old, dict):
            return False
        if old.get("size") != new["size"] or old.get("sha256") != new["sha256"]:
            return False
    return True


def _output_record(path):
    path = Path(path)
    return {"size": path.stat().st_size, "sha256": _sha256(path)}


def _output_matches(path, record):
    if not isinstance(record, dict) or not Path(path).is_file():
        return False
    try:
        return (
            Path(path).stat().st_size == record.get("size")
            and _sha256(path) == record.get("sha256")
        )
    except OSError:
        return False


def valid_bigwig(path, sizes):
    try:
        with pyBigWig.open(str(path)) as bigwig:
            return (
                bigwig.isBigWig()
                and bigwig.chroms() == sizes
                and bigwig.header()["nBasesCovered"] > 0
            )
    except (RuntimeError, OSError, ValueError, TypeError):
        return False


def valid_bigbed(path):
    try:
        with Path(path).open("rb") as handle:
            return handle.read(4) == BIGBED_MAGIC and Path(path).stat().st_size > 0
    except OSError:
        return False


def _load_condition_manifest():
    try:
        manifest = json.loads(CONDITION_MANIFEST.read_text())
    except (OSError, ValueError):
        return {}
    if not isinstance(manifest, dict):
        return {}
    if (
        manifest.get("version") != CONDITION_MANIFEST_VERSION
        or manifest.get("script_version") != CONDITION_SCRIPT_VERSION
    ):
        return {}
    outputs = manifest.get("outputs")
    return outputs if isinstance(outputs, dict) else {}


def _cached_entry(manifest_outputs, name, dependencies, output, validator):
    entry = manifest_outputs.get(name)
    if not isinstance(entry, dict):
        entry = None
    if entry is not None:
        if (
            _fingerprints_match(entry.get("inputs"), dependencies)
            and _output_matches(output, entry.get("output"))
            and validator(output)
        ):
            return entry
        return None

    # First run after introducing the manifest: adopt a plausible existing
    # output based on mtime, then pin it with the current input fingerprints.
    try:
        if (
            Path(output).is_file()
            and Path(output).stat().st_size > 0
            and Path(output).stat().st_mtime_ns
            >= max(Path(path).stat().st_mtime_ns for path in dependencies)
            and validator(output)
        ):
            return {"inputs": _fingerprints(dependencies), "output": _output_record(output)}
    except OSError:
        return None
    return None


def _entry(name, dependencies, output):
    return {
        name: {
            "inputs": _fingerprints(dependencies),
            "output": _output_record(output),
        }
    }


def update_condition_manifest(records):
    """Merge output records into the condition manifest atomically."""

    manifest = {}
    try:
        existing = json.loads(CONDITION_MANIFEST.read_text())
        if (
            isinstance(existing, dict)
            and existing.get("version") == CONDITION_MANIFEST_VERSION
            and existing.get("script_version") == CONDITION_SCRIPT_VERSION
            and isinstance(existing.get("outputs"), dict)
        ):
            manifest = existing
    except (OSError, ValueError):
        pass
    outputs = manifest.get("outputs", {})
    outputs.update(records)
    document = {
        "version": CONDITION_MANIFEST_VERSION,
        "script_version": CONDITION_SCRIPT_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "outputs": outputs,
    }
    CONDITION_MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(
        mode="w",
        dir=CONDITION_MANIFEST.parent,
        prefix=".condition-manifest.",
        delete=False,
    ) as handle:
        temporary = Path(handle.name)
        json.dump(document, handle, indent=2, sort_keys=True)
        handle.write("\n")
    temporary.chmod(0o644)
    temporary.replace(CONDITION_MANIFEST)


def write_wgbs(condition, sizes, manifest_outputs=None, force=False):
    if manifest_outputs is None:
        manifest_outputs = _load_condition_manifest()
    filename = f"WGBS_{condition}_mean_CpG.bw"
    sources = [
        INPUT / f"WGBS_{condition}_{replicate}_CpG.bedGraph"
        for replicate in (1, 2)
    ]
    dependencies = [*sources, OUT / "chrom.sizes"]
    output = OUT / filename
    if not force:
        entry = _cached_entry(
            manifest_outputs, filename, dependencies, output,
            lambda path: valid_bigwig(path, sizes),
        )
        if entry is not None:
            print(f"{filename}: reused (manifest inputs and output match)", flush=True)
            return {filename: entry}

    names = list(sizes)
    order = {chrom: rank for rank, chrom in enumerate(names)}
    first, second = (wgbs_calls(path, order) for path in sources)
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
        if not valid_bigwig(path, sizes):
            raise ValueError(f"{condition}: generated WGBS BigWig is not usable")
        path.replace(output)
    print(f"{filename}: {count:,} shared CpGs", flush=True)
    return _entry(filename, dependencies, output)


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


def write_atac(condition, sizes, manifest_outputs=None, force=False):
    if manifest_outputs is None:
        manifest_outputs = _load_condition_manifest()
    prefix = f"ATAC_{condition}"
    names = (f"{prefix}_1", f"{prefix}_2")
    mean_name = f"{prefix}_mean.bw"
    shared_name = f"{prefix}_shared.bb"
    external_signal = os.environ.get("VITE_ATAC_BASE_URL")
    mean_dependencies = [
        ATAC / f"{names[0]}.bw",
        ATAC / f"{names[1]}.bw",
        OUT / "chrom.sizes",
    ]
    shared_dependencies = [
        OUT / f"{names[0]}.bb",
        OUT / f"{names[1]}.bb",
        OUT / "chrom.sizes",
    ]

    mean_entry = None
    if not external_signal:
        mean_entry = None if force else _cached_entry(
            manifest_outputs, mean_name, mean_dependencies, OUT / mean_name,
            lambda path: valid_bigwig(path, sizes),
        )
    shared_entry = None if force else _cached_entry(
        manifest_outputs, shared_name, shared_dependencies, OUT / shared_name,
        valid_bigbed,
    )

    built = []
    with TemporaryDirectory(dir=OUT) as directory:
        staging = Path(directory)
        if mean_entry is None and not external_signal:
            signal = staging / mean_name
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
            if not valid_bigwig(signal, sizes):
                raise ValueError(f"{condition}: generated ATAC mean BigWig is not usable")
            signal.replace(OUT / mean_name)
            built.append("RPGC mean")

        if shared_entry is None:
            first, second = (union_peaks(OUT / f"{name}.bb") for name in names)
            bed = staging / "overlap.bed"
            with bed.open("w") as handle:
                for chrom in first.keys() & second.keys():
                    for start, end in overlapping_peaks(first[chrom], second[chrom]):
                        handle.write(f"{chrom}\t{start}\t{end}\tShared peak\n")
            peaks = staging / shared_name
            bigbed(bed, peaks, OUT / "chrom.sizes", "bed4")
            if not valid_bigbed(peaks):
                raise ValueError(f"{condition}: generated shared peak BigBed is not usable")
            peaks.replace(OUT / shared_name)
            built.append("shared peaks")

    records = {}
    if not external_signal:
        records[mean_name] = (
            mean_entry
            if mean_entry is not None
            else _entry(mean_name, mean_dependencies, OUT / mean_name)[mean_name]
        )
    records[shared_name] = (
        shared_entry
        if shared_entry is not None
        else _entry(shared_name, shared_dependencies, OUT / shared_name)[shared_name]
    )
    status = "reused" if not built else "prepared " + " and ".join(built)
    print(f"{prefix}: {status}", flush=True)
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--atac-only",
        action="store_true",
        help=(
            "Skip optional WGBS mean BigWig exports. This is also implied when "
            "VITE_WGBS_BASE_URL is set. Existing ATAC/WGBS outputs are reused "
            "unless --force is given."
        ),
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help=(
            "Rebuild ATAC shared peaks/mean BigWigs and WGBS means even when "
            "the condition manifest says the inputs and outputs match."
        ),
    )
    args = parser.parse_args()
    sizes = {chrom: int(length) for chrom, length in map(str.split, (OUT / "chrom.sizes").read_text().splitlines())}
    manifest_outputs = _load_condition_manifest()
    with ProcessPoolExecutor(max_workers=4) as pool:
        jobs = [
            pool.submit(write_atac, condition, sizes, manifest_outputs, args.force)
            for condition in CONDITIONS
        ]
        if not args.atac_only and not os.environ.get("VITE_WGBS_BASE_URL"):
            jobs.extend(
                pool.submit(write_wgbs, condition, sizes, manifest_outputs, args.force)
                for condition in (*CONDITIONS, "PN")
            )
        records = {}
        for job in jobs:
            records.update(job.result())
    update_condition_manifest(records)


if __name__ == "__main__":
    main()
