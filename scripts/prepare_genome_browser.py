"""Prepare indexed Dec23 browser assets from Zenodo or a local study archive."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import URLError
from urllib.parse import urlencode, unquote, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener, urlopen
from zipfile import ZipFile

SAMPLES = ("DGZ_1", "DGZ_2", "DZ_1", "DZ_2", "GD_1", "GD_2", "GZ_1", "GZ_2")
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".tools/genome-browser"
ATAC = ROOT / ".tools/reviewer/downloads/E-MTAB-17264"
ZENODO_FILES = "https://zenodo.org/api/records/25089258/files"
ZENODO_FASTA = ("Physalia_utriculus.genome.v1.0.fasta", "7997bbd27cdcebda54bf17b1484fef80")
ZENODO_GFF = ("Physalia_utriculus.annotation.v1.0.gff3", "58ed3c8e72bcc94fd396be3b656d3f49")


def zenodo_asset(directory, filename, checksum):
    directory.mkdir(parents=True, exist_ok=True)
    destination = directory / filename

    def matches(path):
        with path.open("rb") as handle:
            return hashlib.file_digest(handle, "md5").hexdigest() == checksum

    if destination.is_file() and matches(destination):
        return destination
    with TemporaryDirectory(dir=directory) as temp:
        download = Path(temp) / filename
        url = f"{ZENODO_FILES}/{filename}/content"
        with urlopen(url, timeout=60) as response, download.open("wb") as target:
            shutil.copyfileobj(response, target)
        if not matches(download):
            raise ValueError(f"Zenodo checksum mismatch for {filename}")
        download.replace(destination)
    return destination


class BioStudiesRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        if target.scheme != "https" or target.netloc not in {
            "www.ebi.ac.uk", "ftp.ebi.ac.uk", "biostudies.ebi.ac.uk"
        }:
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download_peaks(directory):
    key = os.environ.get("ARRAYEXPRESS_REVIEWER_KEY")
    reviewer_links = ROOT / ".URLS_for_reviewers"
    query = urlencode({"key": key}) if key else ""
    if not query and reviewer_links.exists():
        for line in reviewer_links.read_text().splitlines():
            link = urlsplit(line.strip())
            if (link.scheme, link.netloc, link.path) == (
                "https", "www.ebi.ac.uk", "/biostudies/arrayexpress/studies/E-MTAB-17264"
            ):
                query = link.query
                break

    def download(sample):
        filename = f"ATAC_{sample}.narrowPeak"
        if query:
            endpoint = f"https://www.ebi.ac.uk/biostudies/files/E-MTAB-17264/{filename}?{query}"
        else:
            endpoint = (
                "https://ftp.ebi.ac.uk/pub/databases/biostudies/E-MTAB-/264/"
                f"E-MTAB-17264/Files/{filename}"
            )
        for attempt in range(3):
            try:
                with build_opener(BioStudiesRedirect).open(endpoint, timeout=60) as response:
                    if response.headers.get_content_type() == "text/html":
                        raise ValueError(f"BioStudies returned HTML for {filename}")
                    with (directory / filename).open("wb") as target:
                        shutil.copyfileobj(response, target)
                    size = response.headers.get("Content-Length")
                    downloaded = (directory / filename).stat().st_size
                    if not downloaded or (size is not None and downloaded != int(size)):
                        raise ValueError(f"Incomplete BioStudies download for {filename}")
                print(f"Downloaded {filename}", flush=True)
                return
            except (URLError, OSError, ValueError) as error:
                if attempt == 2:
                    status = getattr(error, "code", type(error).__name__)
                    raise RuntimeError(f"Could not download {filename} from BioStudies ({status})") from None

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(download, SAMPLES))


def bigbed(source, destination, chrom_sizes, bed_type, schema=None):
    sorted_bed = source.parent / "sorted.bed"
    with sorted_bed.open("wb") as handle:
        subprocess.run(["sort", "-k1,1", "-k2,2n", source], stdout=handle,
                       env={"LC_ALL": "C"}, check=True)
    command = ["bedToBigBed", f"-type={bed_type}", "-tab"]
    if schema:
        command.append(f"-as={schema}")
    subprocess.run([*command, sorted_bed, chrom_sizes, destination], check=True)


def prepare_peaks(staging, peak_dir, chrom_sizes):
    schema = staging / "narrowPeak.as"
    schema.write_text("""table narrowPeak
"Called ATAC-seq peaks"
(
string chrom; "Reference sequence"
uint chromStart; "Start"
uint chromEnd; "End"
string name; "Peak name"
uint score; "Peak score"
char[1] strand; "Strand"
float signalValue; "Signal value"
float pValue; "Negative log10 p-value"
float qValue; "Negative log10 q-value"
int peak; "Summit offset"
uint originalScore; "Original narrowPeak score"
)
""")
    peak_bed = staging / "peaks.bed"
    for sample in SAMPLES:
        with (peak_dir / f"ATAC_{sample}.narrowPeak").open() as peaks, peak_bed.open("w") as bed:
            for line_number, line in enumerate(peaks, 1):
                fields = line.rstrip("\r\n").split("\t")
                if len(fields) != 10:
                    raise ValueError(f"{peaks.name}:{line_number}: expected 10 narrowPeak fields")
                # BED score is capped at 1000. Keep the original in its own field.
                score = fields[4]
                fields[4] = str(min(int(score), 1000))
                bed.write("\t".join([*fields, score]) + "\n")
        bigbed(peak_bed, staging / f"ATAC_{sample}.bb", chrom_sizes, "bed6+5", schema)


def prepare(archive, output, fetch_peaks=False, zenodo=False, reference_only=False):
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output) as temp, ExitStack() as stack:
        staging = Path(temp)
        if zenodo:
            cache = output.parent / "zenodo/25089258"
            fasta = zenodo_asset(cache, *ZENODO_FASTA)
            annotation_path = zenodo_asset(cache, *ZENODO_GFF)
            subprocess.run(
                ["samtools", "faidx", "--fai-idx", staging / "reference.fa.fai", fasta], check=True
            )
            annotation = stack.enter_context(annotation_path.open("rb"))
        else:
            genome = stack.enter_context(ZipFile(archive))
            for suffix, target in ((".fasta", "reference.fa"), (".fai", "reference.fa.fai")):
                member, = [name for name in genome.namelist() if name.endswith(suffix)]
                with genome.open(member) as source, (staging / target).open("wb") as dest:
                    shutil.copyfileobj(source, dest)
            member, = [name for name in genome.namelist() if name.endswith(".gff3")]
            annotation = stack.enter_context(genome.open(member))
        peak_dir = staging if fetch_peaks else ATAC
        if fetch_peaks:
            download_peaks(peak_dir)

        sizes = dict(line.split()[:2] for line in (staging / "reference.fa.fai").read_text().splitlines())
        chrom_sizes = staging / "chrom.sizes"
        chrom_sizes.write_text("".join(f"{chrom}\t{size}\n" for chrom, size in sizes.items()))

        features = []
        with (staging / "genes.bed").open("w") as genes, (staging / "exons.bed").open("w") as exons:
            for raw in annotation:
                if raw.startswith(b"##FASTA"):
                    break
                if raw.startswith(b"#") or not raw.strip():
                    continue
                chrom, _, kind, start, end, _, strand, _, attributes = raw.decode().rstrip("\r\n").split("\t")
                if kind not in {"gene", "exon"}:
                    continue
                start, end = int(start) - 1, int(end)
                if not 0 <= start < end <= int(sizes[chrom]):
                    raise ValueError(f"Invalid annotation interval {chrom}:{start}-{end}")
                tags = dict(tag.split("=", 1) for tag in attributes.split(";") if "=" in tag)
                identifier = unquote(tags["ID"])
                name = unquote(tags.get("Name", tags.get("Parent", identifier)))
                (genes if kind == "gene" else exons).write(f"{chrom}\t{start}\t{end}\t{identifier}\t0\t{strand}\n")
                if kind == "gene":
                    features.append(dict(id=identifier, name=name, type="gene", chrom=chrom, start=start, end=end, strand=strand))

        for track in ("genes", "exons"):
            bigbed(staging / f"{track}.bed", staging / f"{track}.bb", chrom_sizes, "bed6")

        if not reference_only:
            prepare_peaks(staging, peak_dir, chrom_sizes)

        (staging / "features.json").write_text(json.dumps({"features": features}, separators=(",", ":")))
        for asset in staging.iterdir():
            if asset.suffix in {".fa", ".fai", ".sizes", ".bb", ".json"}:
                asset.replace(output / asset.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ROOT / "genome.zip")
    parser.add_argument("--reference-only", action="store_true", help="Prepare the reference and annotation without ATAC inputs.")
    parser.add_argument("--zenodo", action="store_true", help="Use the public Zenodo FASTA and GFF3.")
    parser.add_argument("--download-peaks", action="store_true", help="Fetch the eight narrowPeak inputs from BioStudies.")
    args = parser.parse_args()
    if args.reference_only and args.download_peaks:
        parser.error("--reference-only cannot be combined with --download-peaks")
    prepare(args.archive, OUT, args.download_peaks, args.zenodo, args.reference_only)
