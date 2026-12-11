#!/usr/bin/env python3
"""Check byte ranges and CORS for the public study assets used by the atlas.

The study site streams the reference FASTA, BED annotations, ATAC/WGBS signal,
and Hi-C files from Zenodo and BioStudies. RNA BigWigs are bundled with the
Pages site instead because Zenodo throttles the browser's many concurrent range
requests. GitHub Pages builds run this check before preparing the reference so a
missing, private, or misconfigured mirror fails early. Only the first 64 bytes of
every file are requested; the full files are never downloaded.

The check is deliberately standard-library only so it can run before Pixi or
other project dependencies are installed.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import re
import sys
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ZENODO_FILES = "https://zenodo.org/api/records/25089258/files"
BIOSTUDIES_ATAC = "https://ftp.ebi.ac.uk/pub/databases/biostudies/E-MTAB-/264/E-MTAB-17264/Files/"
BIOSTUDIES_WGBS = "https://ftp.ebi.ac.uk/pub/databases/biostudies/E-MTAB-/267/E-MTAB-17267/Files/"
BIOSTUDIES_HIC = "https://ftp.ebi.ac.uk/pub/databases/biostudies/E-MTAB-/439/E-MTAB-17439/Files/"
ATAC_SAMPLES = ("DGZ_1", "DGZ_2", "DZ_1", "DZ_2", "GD_1", "GD_2", "GZ_1", "GZ_2")
USER_AGENT = (
    "multiomics-atlas-asset-check/1.0 "
    "(+https://github.com/jesgj/Putric_multiomics_portal)"
)
RANGE_BYTES = 64
CONTENT_RANGE = re.compile(r"^bytes 0-(\d+)/(\d+)$", re.IGNORECASE)
RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504}


class AssetError(RuntimeError):
    """A remote asset failed its range or CORS check."""


def asset_urls() -> list[tuple[str, str]]:
    """Return (label, URL) pairs for every asset streamed by the study site."""
    assets = [
        ("Zenodo FASTA", f"{ZENODO_FILES}/Physalia_utriculus.genome.v1.0.fasta/content"),
        ("Zenodo GFF3", f"{ZENODO_FILES}/Physalia_utriculus.annotation.v1.0.gff3/content"),
        (
            "Zenodo promoter-proximal BED",
            f"{ZENODO_FILES}/Physalia_utriculus.ATAC.promoter_proximal.bed/content",
        ),
        (
            "Zenodo distal-element BED",
            f"{ZENODO_FILES}/Physalia_utriculus.ATAC.distal_elements.bed/content",
        ),
        (
            "Zenodo RepeatMasker BED",
            f"{ZENODO_FILES}/Physalia_utriculus.repeatmasker.kimura.bed/content",
        ),
    ]
    assets.extend(
        (f"BioStudies ATAC BigWig {sample}", f"{BIOSTUDIES_ATAC}ATAC_{sample}.bw")
        for sample in ATAC_SAMPLES
    )
    assets.extend(
        [
            (
                "BioStudies WGBS bedGraph DGZ_1",
                f"{BIOSTUDIES_WGBS}WGBS_DGZ_1_CpG.bedGraph",
            ),
            (
                "BioStudies WGBS bedGraph PN_2",
                f"{BIOSTUDIES_WGBS}WGBS_PN_2_CpG.bedGraph",
            ),
            ("BioStudies Hi-C .hic", f"{BIOSTUDIES_HIC}HiC_GD.hic"),
        ]
    )
    return assets


def retry_delay(headers, attempt: int) -> float:
    """Honor Retry-After when present, otherwise use bounded exponential backoff."""
    value = headers.get("Retry-After") if headers is not None else None
    if value:
        value = value.strip()
        if value.isdigit():
            return min(float(value), 120.0)
        try:
            when = parsedate_to_datetime(value)
        except (TypeError, ValueError):
            pass
        else:
            if when.tzinfo is None:
                when = when.replace(tzinfo=timezone.utc)
            return min(max(0.0, (when - datetime.now(timezone.utc)).total_seconds()), 120.0)
    return min(float(2**attempt), 30.0)


def read_range(
    url: str, origin: str, timeout: float, attempts: int
) -> tuple[int, object, bytes]:
    """Request only the first 64 bytes, retrying transient failures."""
    headers = {
        "Range": f"bytes=0-{RANGE_BYTES - 1}",
        "Origin": origin,
        "User-Agent": USER_AGENT,
        "Accept-Encoding": "identity",
    }
    for attempt in range(attempts):
        request = Request(url, headers=headers, method="GET")
        try:
            with urlopen(request, timeout=timeout) as response:
                status = getattr(response, "status", response.getcode())
                response_headers = response.headers
                body = response.read(RANGE_BYTES)
                return status, response_headers, body
        except HTTPError as error:
            if error.code not in RETRYABLE_STATUS or attempt + 1 >= attempts:
                raise AssetError(f"HTTP {error.code} {error.reason}") from None
            delay = retry_delay(error.headers, attempt)
            detail = f"HTTP {error.code} {error.reason}"
        except (URLError, TimeoutError, ConnectionError, OSError) as error:
            if attempt + 1 >= attempts:
                reason = getattr(error, "reason", error)
                raise AssetError(f"request failed: {reason}") from None
            delay = retry_delay(None, attempt)
            detail = str(error)
        print(
            f"  retrying in {delay:.0f}s ({detail})",
            file=sys.stderr,
            flush=True,
        )
        sleep(delay)
    raise AssetError("request failed after retries")


def verify_asset(label: str, url: str, origin: str, timeout: float, attempts: int) -> bool:
    """Check one URL for HTTP 206, a 0-63 Content-Range, and CORS."""
    try:
        status, headers, body = read_range(url, origin, timeout, attempts)
    except AssetError as error:
        print(f"FAIL {label}: {error}", flush=True)
        return False

    problems = []
    if status != 206:
        problems.append(f"HTTP {status} instead of 206")

    content_range = (headers.get("Content-Range") or "").strip()
    match = CONTENT_RANGE.fullmatch(content_range)
    total = None
    if match is None:
        problems.append(f"missing or invalid Content-Range {content_range!r}")
    else:
        end, total = (int(part) for part in match.groups())
        if end != RANGE_BYTES - 1:
            problems.append(f"unexpected range end {end}")
        if total <= RANGE_BYTES:
            problems.append(f"unexpected file size {total}")
        if len(body) != RANGE_BYTES:
            problems.append(f"received {len(body)} bytes instead of {RANGE_BYTES}")

    allowed = headers.get("Access-Control-Allow-Origin")
    allowed_origins = {
        part.strip().rstrip("/") for part in (allowed or "").split(",") if part.strip()
    }
    if "*" not in allowed_origins and origin.rstrip("/") not in allowed_origins:
        problems.append(
            f"CORS Access-Control-Allow-Origin {allowed!r} does not allow {origin!r}"
        )

    if problems:
        print(f"FAIL {label}: {'; '.join(problems)}", flush=True)
        return False

    size = f"{total} bytes" if total is not None else "unknown size"
    print(f"PASS {label}: HTTP 206, {size}, CORS {allowed.strip()}", flush=True)
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--origin",
        default="https://jesgj.github.io",
        help="Browser origin that must be allowed by CORS (default: %(default)s)",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=60.0,
        help="Per-request timeout in seconds (default: %(default)s)",
    )
    parser.add_argument(
        "--attempts",
        type=int,
        default=4,
        help="Attempts per asset for transient failures (default: %(default)s)",
    )
    args = parser.parse_args(argv)
    if args.attempts < 1:
        parser.error("--attempts must be at least 1")
    if not re.match(r"^https?://[^/]+/?$", args.origin):
        parser.error("--origin must be an http(s) origin without a path")
    origin = args.origin.rstrip("/")

    assets = asset_urls()
    print(f"Checking {len(assets)} remote assets for {origin}", flush=True)
    failures = 0
    for label, url in assets:
        if not verify_asset(label, url, origin, args.timeout, args.attempts):
            failures += 1
    print(
        f"Summary: {len(assets) - failures} passed, {failures} failed",
        flush=True,
    )
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
