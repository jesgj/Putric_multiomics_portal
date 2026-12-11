"""Index the published Dec23 RepeatMasker BED without copying its records into Pages."""

import argparse
from hashlib import md5
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

from prepare_genome_browser import OUT, ROOT

EXPECTED_MD5 = "7bfe5ea51f4b25622b2070e7cc51c052"
OUTPUT = ROOT / "web/annotation-index/repeatmasker.json"
BLOCK_SIZE = 128 * 1024


def index_bed(path, sizes, expected_md5):
    contigs = {}
    digest = md5()
    offset = 0
    current_chrom = None
    with path.open("rb") as handle:
        for number, line in enumerate(handle, 1):
            digest.update(line)
            line_start = offset
            offset += len(line)
            if not line.strip() or line.startswith((b"#", b"track ", b"browser ")):
                continue
            columns = line.rstrip(b"\r\n").split(b"\t", 3)
            try:
                chrom = columns[0].decode("ascii")
                start, end = int(columns[1]), int(columns[2])
                chrom_size = sizes[chrom]
            except (IndexError, ValueError, KeyError) as error:
                raise ValueError(f"Invalid Dec23 BED row {number}") from error
            if not 0 <= start < end <= chrom_size:
                raise ValueError(f"Invalid Dec23 BED interval at row {number}: {chrom}:{start}-{end}")
            if chrom != current_chrom:
                if chrom in contigs:
                    raise ValueError(f"Contig {chrom} is not contiguous in the published BED")
                current_chrom = chrom
                blocks = contigs[chrom] = []
                previous_start = -1
                max_end = 0
            if start < previous_start:
                raise ValueError(f"Unsorted published BED at row {number}: {chrom}:{start}")
            previous_start = start
            # A cumulative end keeps nested and long repeats discoverable by
            # the region lookup even when neighboring starts have moved on.
            max_end = max(max_end, end)
            if not blocks or line_start - blocks[-1][2] >= BLOCK_SIZE:
                blocks.append([start, max_end, line_start, offset])
            else:
                blocks[-1][1] = max_end
                blocks[-1][3] = offset
    if not contigs or digest.hexdigest() != expected_md5:
        raise ValueError("BED contents do not match the file published by Zenodo")
    return {"version": 1, "size": offset, "contigs": contigs}


def source_md5(path):
    digest = md5()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def index_is_current(output, source):
    if not output.is_file() or output.stat().st_size == 0:
        return False
    if source_md5(source) != EXPECTED_MD5:
        return False
    try:
        index = json.loads(output.read_text())
    except (OSError, ValueError):
        return False
    return (
        isinstance(index, dict)
        and index.get("version") == 1
        and index.get("size") == source.stat().st_size
        and isinstance(index.get("contigs"), dict)
        and bool(index["contigs"])
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bed", type=Path, help="Unmodified Physalia_utriculus.repeatmasker.kimura.bed from Zenodo")
    parser.add_argument(
        "--force",
        action="store_true",
        help="Rebuild even when the source MD5 matches the published file and the output index is valid.",
    )
    args = parser.parse_args()
    if not args.force and index_is_current(OUTPUT, args.bed):
        print(
            f"{OUTPUT}: current (source MD5 matches the published file and the "
            "output is nonempty); skipping rebuild (use --force to rebuild)",
            flush=True,
        )
        return
    sizes = {chrom: int(size) for chrom, size in map(str.split, (OUT / "chrom.sizes").read_text().splitlines())}
    index = index_bed(args.bed, sizes, EXPECTED_MD5)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", dir=OUTPUT.parent, delete=False) as handle:
        json.dump(index, handle, separators=(",", ":"))
        handle.write("\n")
    temporary = Path(handle.name)
    temporary.chmod(0o644)
    temporary.replace(OUTPUT)
    print(f"Indexed {index['size']:,} bytes in {len(index['contigs']):,} Dec23 contigs: {OUTPUT}")


if __name__ == "__main__":
    main()
