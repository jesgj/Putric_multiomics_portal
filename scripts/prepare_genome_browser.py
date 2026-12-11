"""Prepare indexed Dec23 browser assets from Zenodo or a local study archive.

The expensive extraction, indexing, and BigBed builds are incremental. A
manifest at ``.tools/genome-browser/.prepare-manifest.json`` records the source
inputs (FASTA/GFF archive or pinned Zenodo checksums plus narrowPeak files),
the script version, and the expected outputs with sizes and SHA-256 digests.
When every recorded input and output still matches, preparation is skipped.
Use ``--force`` to rebuild anyway.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.error import URLError
from urllib.parse import urlencode, unquote, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener, urlopen
from zipfile import ZipFile

SAMPLES = ("DGZ_1", "DGZ_2", "DZ_1", "DZ_2", "GD_1", "GD_2", "GZ_1", "GZ_2")
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".tools/genome-browser"
ATAC = ROOT / ".tools/reviewer/downloads/E-MTAB-17264"
MANIFEST = OUT / ".prepare-manifest.json"
ZENODO_FILES = "https://zenodo.org/api/records/25089258/files"
ZENODO_FASTA = ("Physalia_utriculus.genome.v1.0.fasta", "7997bbd27cdcebda54bf17b1484fef80")
ZENODO_GFF = ("Physalia_utriculus.annotation.v1.0.gff3", "58ed3c8e72bcc94fd396be3b656d3f49")

# Bump this whenever the build logic changes in a way that invalidates cached
# outputs. The manifest schema itself has its own version.
SCRIPT_VERSION = 2
MANIFEST_VERSION = 1

_INTEGER_SCORE_RE = re.compile(r"[+-]?[0-9]+\Z")
_DECIMAL_SCORE_RE = re.compile(
    r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?\Z"
)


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


def download_peaks(directory, force=False):
    """Download the published narrowPeak files into a persistent directory."""

    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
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
        destination = directory / filename
        if not force and destination.is_file() and destination.stat().st_size > 0:
            print(f"Using cached {filename}", flush=True)
            return
        if query:
            endpoint = f"https://www.ebi.ac.uk/biostudies/files/E-MTAB-17264/{filename}?{query}"
        else:
            endpoint = (
                "https://ftp.ebi.ac.uk/pub/databases/biostudies/E-MTAB-/264/"
                f"E-MTAB-17264/Files/{filename}"
            )
        for attempt in range(3):
            temporary = None
            try:
                with build_opener(BioStudiesRedirect).open(endpoint, timeout=60) as response:
                    if response.headers.get_content_type() == "text/html":
                        raise ValueError(f"BioStudies returned HTML for {filename}")
                    with NamedTemporaryFile(dir=directory, delete=False) as raw:
                        temporary = Path(raw.name)
                        shutil.copyfileobj(response, raw)
                    size = response.headers.get("Content-Length")
                    downloaded = temporary.stat().st_size
                    if not downloaded or (size is not None and downloaded != int(size)):
                        raise ValueError(f"Incomplete BioStudies download for {filename}")
                temporary.chmod(0o644)
                temporary.replace(destination)
                print(f"Downloaded {filename}", flush=True)
                return
            except (URLError, OSError, ValueError) as error:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
                if attempt == 2:
                    status = getattr(error, "code", type(error).__name__)
                    raise RuntimeError(f"Could not download {filename} from BioStudies ({status})") from None

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(download, SAMPLES))


def bigbed(source, destination, chrom_sizes, bed_type, schema=None):
    sorted_bed = source.parent / "sorted.bed"
    environment = dict(os.environ)
    environment["LC_ALL"] = "C"
    with sorted_bed.open("wb") as handle:
        subprocess.run(["sort", "-k1,1", "-k2,2n", source], stdout=handle,
                       env=environment, check=True)
    command = ["bedToBigBed", f"-type={bed_type}", "-tab"]
    if schema:
        command.append(f"-as={schema}")
    subprocess.run([*command, sorted_bed, chrom_sizes, destination], check=True)


def parse_narrowpeak_score(text, source, line_number):
    """Return (BED score 0..1000, original integer score).

    narrowPeak scores are integers, commonly 0..1000. Some published files use
    integer-valued decimals or values outside the conventional range. Accept
    integer-like spellings, clamp only the BED score, and preserve the original
    numeric value in the extra ``originalScore`` column. Malformed scores fail
    with the source filename and line number rather than being coerced.
    """

    stripped = text.strip()
    if _INTEGER_SCORE_RE.fullmatch(stripped):
        original = int(stripped)
    elif _DECIMAL_SCORE_RE.fullmatch(stripped):
        value = float(stripped)
        if not math.isfinite(value) or not value.is_integer():
            raise ValueError(
                f"{source}:{line_number}: invalid narrowPeak score {text!r}; "
                "expected an integer"
            )
        original = int(value)
    else:
        raise ValueError(
            f"{source}:{line_number}: invalid narrowPeak score {text!r}; "
            "expected an integer"
        )
    return max(0, min(original, 1000)), original


def _is_header_line(text):
    stripped = text.lstrip()
    if stripped.startswith("#"):
        return True
    if stripped.startswith("track") and (
        len(stripped) == 5 or stripped[5].isspace()
    ):
        return True
    if stripped.startswith("browser") and (
        len(stripped) == 7 or stripped[7].isspace()
    ):
        return True
    return False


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
int originalScore; "Original narrowPeak score"
)
""")
    peak_bed = staging / "peaks.bed"
    for sample in SAMPLES:
        source = peak_dir / f"ATAC_{sample}.narrowPeak"
        if not source.is_file():
            raise FileNotFoundError(
                f"missing local narrowPeak input {source}; "
                "rerun with --download-peaks to fetch it from BioStudies"
            )
        with source.open() as peaks, peak_bed.open("w") as bed:
            for line_number, line in enumerate(peaks, 1):
                text = line.rstrip("\r\n")
                if not text.strip() or _is_header_line(text):
                    continue
                fields = text.split("\t")
                if len(fields) != 10:
                    raise ValueError(
                        f"{source}:{line_number}: expected 10 narrowPeak "
                        f"fields, found {len(fields)}"
                    )
                # BED score is capped at 1000. Keep the original integer in its
                # own field so callers can recover values such as 1391.
                score, original = parse_narrowpeak_score(
                    fields[4], source, line_number
                )
                fields[4] = str(score)
                bed.write("\t".join([*fields, str(original)]) + "\n")
        bigbed(peak_bed, staging / f"ATAC_{sample}.bb", chrom_sizes, "bed6+5", schema)


def _sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _file_record(path):
    path = Path(path)
    return {"size": path.stat().st_size, "sha256": _sha256(path)}


def _record_matches(path, record):
    if not isinstance(record, dict) or not path.is_file():
        return False
    try:
        return (
            path.stat().st_size == record.get("size")
            and _sha256(path) == record.get("sha256")
        )
    except OSError:
        return False


def _identity_matches(recorded, expected):
    if not isinstance(recorded, dict):
        return False
    # Paths are intentionally not compared: the same pinned Zenodo file or
    # narrowPeak content may live at a different checkout/cache location.
    keys = {"source", "filename", "md5", "size", "sha256"}
    return all(recorded.get(key) == expected.get(key) for key in keys if key in expected)


def _load_manifest(path):
    try:
        manifest = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    return manifest if isinstance(manifest, dict) else None


def _write_manifest(path, manifest):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(
        mode="w", dir=path.parent, prefix=".prepare-manifest.", delete=False
    ) as handle:
        temporary = Path(handle.name)
        json.dump(manifest, handle, indent=2, sort_keys=True)
        handle.write("\n")
    temporary.chmod(0o644)
    temporary.replace(path)


def _expected_outputs(reference_only, zenodo):
    names = {
        "reference.fa.fai",
        "chrom.sizes",
        "genes.bb",
        "exons.bb",
        "features.json",
    }
    # The study site streams the FASTA from Zenodo in production; only the
    # index and annotation assets are bundled. Local archive builds also keep a
    # reference FASTA for the development server.
    if not zenodo:
        names.add("reference.fa")
    if not reference_only:
        names.update(f"ATAC_{sample}.bb" for sample in SAMPLES)
    return names


def _collect_inputs(archive, zenodo, reference_only):
    """Return source identities for the manifest, or None when not verifiable.

    Zenodo inputs are identified by the pinned MD5 checksums in the URL list, so
    a cached build can be reused even when the local source cache is absent.
    Local archives and peaks are hashed. Missing local peaks only make the
    manifest non-verifiable; ``--download-peaks`` will fetch them.
    """

    if zenodo:
        inputs = {
            "fasta": {
                "source": "zenodo",
                "filename": ZENODO_FASTA[0],
                "md5": ZENODO_FASTA[1],
            },
            "gff": {
                "source": "zenodo",
                "filename": ZENODO_GFF[0],
                "md5": ZENODO_GFF[1],
            },
            "peaks": {},
        }
    else:
        archive = Path(archive)
        if not archive.is_file():
            return None
        identity = {
            "source": "archive",
            "path": str(archive),
            "size": archive.stat().st_size,
            "sha256": _sha256(archive),
        }
        inputs = {
            "fasta": dict(identity),
            "gff": dict(identity),
            "peaks": {},
        }

    if reference_only:
        return inputs

    for sample in SAMPLES:
        path = ATAC / f"ATAC_{sample}.narrowPeak"
        if not path.is_file() or path.stat().st_size == 0:
            # Missing peaks make the cached output unverifiable. The caller may
            # download them (--download-peaks) and re-check before rebuilding.
            return None
        inputs["peaks"][sample] = {
            "path": str(path),
            "size": path.stat().st_size,
            "sha256": _sha256(path),
        }
    return inputs


def _manifest_matches(manifest, inputs, outputs, zenodo, output):
    if not manifest:
        return False
    if manifest.get("version") != MANIFEST_VERSION:
        return False
    if manifest.get("script_version") != SCRIPT_VERSION:
        return False
    if bool(manifest.get("zenodo")) != bool(zenodo):
        return False

    recorded_inputs = manifest.get("inputs")
    if not isinstance(recorded_inputs, dict):
        return False
    for role, expected in inputs.items():
        if role == "peaks":
            recorded_peaks = recorded_inputs.get("peaks")
            if not isinstance(recorded_peaks, dict):
                return False
            for sample, expected_peak in expected.items():
                if not _identity_matches(
                    recorded_peaks.get(sample), expected_peak
                ):
                    return False
        elif not _identity_matches(recorded_inputs.get(role), expected):
            return False

    recorded_outputs = manifest.get("outputs")
    if not isinstance(recorded_outputs, dict):
        return False
    for name in outputs:
        if not _record_matches(Path(output) / name, recorded_outputs.get(name)):
            return False
    return True


def prepare(archive, output, fetch_peaks=False, zenodo=False, reference_only=False, force=False):
    archive = Path(archive)
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    manifest_path = output / ".prepare-manifest.json"
    needed_outputs = _expected_outputs(reference_only, zenodo)
    inputs = _collect_inputs(archive, zenodo, reference_only)

    if not force and inputs is not None:
        manifest = _load_manifest(manifest_path)
        if _manifest_matches(manifest, inputs, needed_outputs, zenodo, output):
            print(
                "prepare_genome_browser: outputs are current "
                f"(manifest {manifest_path}); use --force to rebuild",
                flush=True,
            )
            return
    elif not force and fetch_peaks and not reference_only:
        # A cached build may be complete except for the narrowPeak inputs.
        # Fetch just those files and re-check the manifest before paying for a
        # reference extraction/reindex.
        manifest = _load_manifest(manifest_path)
        if manifest:
            download_peaks(ATAC)
            inputs = _collect_inputs(archive, zenodo, reference_only)
            if inputs is not None and _manifest_matches(
                manifest, inputs, needed_outputs, zenodo, output
            ):
                print(
                    "prepare_genome_browser: outputs are current "
                    f"(manifest {manifest_path}); downloaded missing peaks and "
                    "skipped the rebuild (use --force to rebuild)",
                    flush=True,
                )
                return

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
        peak_dir = ATAC
        if fetch_peaks:
            download_peaks(peak_dir, force=force)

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
        for name in needed_outputs:
            asset = staging / name
            if not asset.is_file():
                raise RuntimeError(
                    f"prepare_genome_browser: expected output {name} was not produced"
                )
            asset.replace(output / name)

    if inputs is None:
        inputs = _collect_inputs(archive, zenodo, reference_only)
    if inputs is None:
        raise RuntimeError(
            "prepare_genome_browser: cannot record source inputs in the manifest"
        )
    outputs = {
        name: _file_record(output / name) for name in sorted(needed_outputs)
    }
    manifest = {
        "version": MANIFEST_VERSION,
        "script_version": SCRIPT_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "zenodo": bool(zenodo),
        "reference_only": bool(reference_only),
        "download_peaks": bool(fetch_peaks),
        "archive": None if zenodo else str(archive),
        "inputs": inputs,
        "outputs": outputs,
    }
    _write_manifest(manifest_path, manifest)
    print(
        f"prepare_genome_browser: prepared {len(outputs)} assets in {output} "
        f"(manifest {manifest_path})",
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ROOT / "genome.zip")
    parser.add_argument("--reference-only", action="store_true", help="Prepare the reference and annotation without ATAC inputs.")
    parser.add_argument("--zenodo", action="store_true", help="Use the public Zenodo FASTA and GFF3.")
    parser.add_argument(
        "--download-peaks",
        action="store_true",
        help=(
            "Fetch the eight narrowPeak inputs from BioStudies into the "
            "persistent .tools/reviewer/downloads/E-MTAB-17264 directory."
        ),
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Rebuild even when the manifest says all inputs and outputs are current.",
    )
    args = parser.parse_args()
    if args.reference_only and args.download_peaks:
        parser.error("--reference-only cannot be combined with --download-peaks")
    prepare(
        args.archive,
        OUT,
        args.download_peaks,
        args.zenodo,
        args.reference_only,
        force=args.force,
    )
