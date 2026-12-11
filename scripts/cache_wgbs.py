"""Cache the Dec23 WGBS browser tracks and check their published HTTPS URLs."""

import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

import pyBigWig

from index_wgbs import SOURCE, SOURCE_SIZES
from prepare_condition_tracks import CONDITIONS, update_condition_manifest, write_wgbs
from prepare_genome_browser import OUT
from prepare_wgbs import INPUT, convert

PAGES_ORIGIN = "https://jesgj.github.io"


def cache_source(source, size):
    if source.is_file() and source.stat().st_size == size:
        return
    with TemporaryDirectory(dir=source.parent) as temp:
        target = Path(temp) / source.name
        with urlopen(SOURCE + source.name, timeout=60) as response, target.open("wb") as handle:
            shutil.copyfileobj(response, handle)
        if target.stat().st_size != size:
            raise ValueError(f"{source.name}: file size differs from the BioStudies listing")
        target.replace(source)


def cached_track(track, dependencies, sizes):
    if not track.is_file() or track.stat().st_mtime_ns < max(p.stat().st_mtime_ns for p in dependencies):
        return False
    try:
        with pyBigWig.open(str(track)) as bw:
            return bw.isBigWig() and bw.chroms() == sizes and bw.header()["nBasesCovered"] > 0
    except RuntimeError:
        return False


def prepare(force):
    chrom_sizes = OUT / "chrom.sizes"
    sizes = {chrom: int(length) for chrom, length in map(str.split, chrom_sizes.read_text().splitlines())}
    INPUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(max_workers=4) as pool:
        jobs = []
        for condition in (*CONDITIONS, "PN"):
            sources = []
            for replicate, size in enumerate(SOURCE_SIZES[condition], 1):
                prefix = f"WGBS_{condition}_{replicate}_CpG"
                source, track = INPUT / f"{prefix}.bedGraph", OUT / f"{prefix}.bw"
                cache_source(source, size)
                sources.append(source)
                if force or not cached_track(track, [chrom_sizes, source], sizes):
                    jobs.append(pool.submit(convert, source, track, sizes))
            mean = OUT / f"WGBS_{condition}_mean_CpG.bw"
            if force or not cached_track(mean, [chrom_sizes, *sources], sizes):
                jobs.append(pool.submit(write_wgbs, condition, sizes, force=force))
        records = {}
        for job in jobs:
            result = job.result()
            if result:
                records.update(result)
    update_condition_manifest(records)
    print(f"WGBS cache ready: 15 BigWigs in {OUT} ({len(jobs)} regenerated)")


def check_published(base, origin):
    parts = urlsplit(base)
    if parts.scheme != "https" or not parts.netloc or parts.query or parts.fragment or parts.username:
        raise ValueError("The WGBS base must be a public HTTPS directory URL.")

    def check(filename):
        url = f"{base.rstrip('/')}/{filename}"
        for start in (0, 64):
            span = f"{start}-{start + 63}"
            request = Request(url, headers={"Range": f"bytes={span}", "Origin": origin})
            with urlopen(request, timeout=30) as response:
                if (
                    response.status != 206
                    or not response.headers.get("Content-Range", "").startswith(f"bytes {span}/")
                    or response.headers.get("Access-Control-Allow-Origin") not in {"*", origin}
                ):
                    raise ValueError(f"{filename}: expected byte range {span} with CORS for {origin}")
                data = response.read(64)
                if len(data) != 64 or (start == 0 and data[:4] != bytes.fromhex("26fc8f88")):
                    raise ValueError(f"{filename}: invalid BigWig byte range {span}")
        return filename

    filenames = [
        f"WGBS_{condition}_{sample}_CpG.bw"
        for condition in SOURCE_SIZES
        for sample in ("1", "2", "mean")
    ]
    with ThreadPoolExecutor(max_workers=4) as pool:
        for filename in pool.map(check, filenames):
            print(f"Verified {filename}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--force", action="store_true", help="Rebuild all BigWigs from the cached bedGraphs.")
    mode.add_argument("--check-url", help="Verify an existing public BigWig directory instead of converting.")
    parser.add_argument("--origin", default=PAGES_ORIGIN, help="Pages origin used in the CORS check.")
    args = parser.parse_args()
    if args.check_url is not None:
        check_published(args.check_url, args.origin)
    else:
        prepare(args.force)
