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

The checker accepts plain or gzip-compressed files and reports interval issues and observed coordinate bounds. Add `--chrom-sizes PATH` when reference-derived sizes are available. Use `--json` for a machine-readable report or `--strict` to make warnings fail the check.

Observed ends are maxima in each input file. They are insufficient to establish contig lengths, coordinate conventions, or methylation units. The WGBS check validates the first four columns and flags additional columns for review before conversion.
