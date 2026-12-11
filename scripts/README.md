# Offline preparation and validation

1. Prepare chromosome sizes from the finalized reference and validate contig names and lengths.
2. Inventory or prepare signal and interval tracks with manuscript-matched processing and provenance.
3. Build the full feature index and GenomeSpy specification from validated inputs. Use zero-based, half-open intervals internally.
4. Validate asset integrity and test HTTP byte ranges and CORS from the intended browser origin.
5. Generate the ShinyCell2 runtime bundle independently from the finalized gonodendron object.

## Check downloaded tracks

Run from the repository root with local paths:

```sh
pixi run python scripts/preflight_tracks.py atac-narrowpeak PATH_TO_PEAKS
pixi run python scripts/preflight_tracks.py wgbs-bedgraph PATH_TO_SIGNAL
```

The checker accepts plain or gzip-compressed files and reports interval issues
and observed coordinate bounds. Add `--chrom-sizes PATH` when reference-derived
sizes are available. Use `--json` for a machine-readable report or `--strict` to
make warnings fail the check.

The deposited WGBS files carry a MethylDackel `track` header and six columns.
Use:

```sh
pixi run python scripts/preflight_tracks.py wgbs-bedgraph PATH_TO_SIGNAL \
  --chrom-sizes .tools/genome-browser/chrom.sizes \
  --ignore-contig lambda --allow-header --allow-extra-columns
```

`--ignore-contig NAME` is repeatable and excludes control contigs such as
`lambda` from reference-size and failure checks while still reporting their
interval count. `--allow-header` suppresses the comment/track/browser warning.
`--allow-extra-columns` validates the first four columns and accepts the
additional MethylDackel methylated/unmethylated columns without warning.
Observed ends are maxima in each input file. They are insufficient to establish
contig lengths, coordinate conventions, or methylation units; the WGBS check
deliberately does not assume a methylation range.

## Preparation and reuse

- `prepare_genome_browser.py` accepts `--force`. It writes
  `.tools/genome-browser/.prepare-manifest.json` and skips verified outputs.
  `--download-peaks` caches the eight narrowPeak files in
  `.tools/reviewer/downloads/E-MTAB-17264/`.
- `prepare_condition_tracks.py` accepts `--force` and reuses verified ATAC
  shared-peak/mean and optional WGBS mean outputs via
  `.tools/genome-browser/.condition-manifest.json`. `--atac-only` skips WGBS.
- `index_wgbs.py` and `index_repeatmasker.py` accept `--force` and skip current
  indexes by default.
- `cache_wgbs.py` downloads missing original bedGraphs and reuses valid WGBS
  BigWig exports; see the web documentation.

## Remote checks

`scripts/check_remote_assets.py --origin https://ORIGIN` requests 64 bytes from
each public FASTA/GFF, ATAC BigWig, WGBS bedGraph, annotation BED, and Hi-C URL.
It verifies HTTP 206, `Content-Range`, and CORS before a Pages build. RNA BigWigs
are checked into the repository and verified by `prepare_rnaseq.py --local-only`,
not downloaded from Zenodo. `index_wgbs.py --check-remote` verifies all ten WGBS
indexes and their byte fingerprints.
