"""Cache the 20 public RNA-seq BigWigs for the portal."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
from time import sleep
from urllib.error import HTTPError, URLError

from prepare_genome_browser import OUT, ROOT, zenodo_asset

# Published checksums for forward and reverse coverage in Zenodo 25089258.
CHECKSUMS = {
    "DGZ_1": ("0175d85770425fac1e371c2a95e001f9", "0c6274bce8b3d2d3477761add3885172"),
    "DGZ_2": ("fc0bf9ad2cf7a85d801abdd1c98fc892", "fdd2317e67e1339ac5a13007388ccf05"),
    "GD_1": ("bdfa824e83dd25a8274c15f088c62c32", "2a08e959ca65613d60281a2a23ef6839"),
    "GD_2": ("86d4395e052307e17caf2ceb81db5923", "4db49d648588b5c5e34ce3b05d1ca040"),
    "GZ_1": ("d041f72ded0c0dae36d4a462f39e7e32", "e9e7fc004eba2572c612b6f60dd88206"),
    "GZ_2": ("613e933df39972c8a137ed88d10790c7", "ad0cd5ae05fa50bb81864e63808cd2a3"),
    "PN_1": ("1811be8f5c511dbc072d48401a53d701", "a45fa82ad379073d1f0e019b1a0f6d51"),
    "PN_2": ("2110efeb343f39cf90238a2cb87de6af", "63bf06ba58a5113c00d1f35f99e48e5e"),
    "TE_1": ("953a44c9c32898b1c486e47f21ad22a9", "3b51ca359cf58bab49fc72afc0d7350f"),
    "TE_2": ("66e2fba404c82ec72b109760e1269796", "96bd31b63f6c4188eff4aa92c6ce60ba"),
}


def download(asset, local_only=False):
    filename, checksum = asset
    tracked_copy = ROOT / "data/rnaseq" / filename
    if tracked_copy.is_file():
        with tracked_copy.open("rb") as handle:
            if file_digest(handle, "md5").hexdigest() != checksum:
                raise ValueError(f"Zenodo checksum mismatch for {tracked_copy}")
        print(f"Verified {filename}", flush=True)
        return
    if local_only:
        raise FileNotFoundError(f"Missing checked-in RNA-seq BigWig: {tracked_copy}")
    for delay in (15, 30, None):
        try:
            zenodo_asset(OUT.parent / "zenodo/25089258", filename, checksum)
            print(f"Verified {filename}", flush=True)
            return
        except URLError as error:
            if delay is None or (isinstance(error, HTTPError) and error.code not in {429, 500, 502, 503, 504}):
                raise
            retry_after = error.headers.get("Retry-After", "") if isinstance(error, HTTPError) else ""
            sleep(max(delay, int(retry_after)) if retry_after.isdecimal() else delay)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local-only", action="store_true", help="Verify checked-in files without downloading.")
    args = parser.parse_args()
    assets = [
        (f"RNAseq_{sample}.{strand}.bw", checksum)
        for sample, checksums in CHECKSUMS.items()
        for strand, checksum in zip(("fwd", "rev"), checksums, strict=True)
    ]
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda asset: download(asset, args.local_only), assets))
