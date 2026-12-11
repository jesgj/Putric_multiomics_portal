"""Convert Dec23 MethylDackel CpG bedGraphs to indexed methylation fractions."""

from concurrent.futures import ProcessPoolExecutor
from itertools import groupby, islice
from pathlib import Path
from tempfile import TemporaryDirectory
import os

import pyBigWig

from prepare_genome_browser import OUT, ROOT, SAMPLES

INPUT = ROOT / ".tools/reviewer/downloads/E-MTAB-17267"
WGBS_SAMPLES = (*SAMPLES, "PN_1", "PN_2")


def convert(source, output, sizes):
    order = {chrom: index for index, chrom in enumerate(sizes)}
    previous_chrom = -1
    count = 0
    with TemporaryDirectory(dir=output.parent) as temp:
        target = Path(temp) / output.name
        with source.open() as bed, pyBigWig.open(str(target), "w") as bigwig:
            if not bed.readline().startswith("track type=\"bedGraph\""):
                raise ValueError(f"{source.name}: missing MethylDackel bedGraph header")
            bigwig.addHeader(list(sizes.items()))
            for chrom, lines in groupby(
                bed, key=lambda line: (line.split(None, 1) or [""])[0]
            ):
                if chrom == "lambda":
                    continue
                rank = order.get(chrom, -1)
                if rank <= previous_chrom:
                    raise ValueError(f"{source.name}: unexpected or unsorted contig {chrom}")
                previous_chrom = rank
                previous_end = 0
                while batch := list(islice(lines, 100_000)):
                    starts, ends, fractions = [], [], []
                    for line in batch:
                        fields = line.split()
                        if len(fields) < 6:
                            raise ValueError(
                                f"{source.name}: expected at least 6 columns, "
                                f"found {len(fields)}"
                            )
                        _, start, end, percent, _, _ = fields[:6]
                        start, end, percent = int(start), int(end), int(percent)
                        if not (previous_end <= start < end <= sizes[chrom] and 0 <= percent <= 100):
                            raise ValueError(f"{source.name}: invalid interval or percentage at {chrom}:{start}-{end}")
                        starts.append(start)
                        ends.append(end)
                        fractions.append(percent / 100)
                        previous_end = end
                    bigwig.addEntries([chrom] * len(starts), starts, ends=ends, values=fractions, validate=False)
                    count += len(starts)
        if not count:
            raise ValueError(f"{source.name}: no Dec23 intervals")
        target.replace(output)
    print(f"{output.name}: {count:,} CpG intervals", flush=True)


def main():
    if os.environ.get("VITE_WGBS_BASE_URL"):
        return
    sizes = {chrom: int(length) for chrom, length in map(str.split, (OUT / "chrom.sizes").read_text().splitlines())}
    with ProcessPoolExecutor(max_workers=4) as pool:
        jobs = [
            pool.submit(convert, INPUT / f"WGBS_{sample}_CpG.bedGraph",
                        OUT / f"WGBS_{sample}_CpG.bw", sizes)
            for sample in WGBS_SAMPLES
        ]
        for job in jobs:
            job.result()


if __name__ == "__main__":
    main()
