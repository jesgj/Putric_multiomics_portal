# Validation

The automated suites are intentionally small and dependency-light:

- `tests/*.test.mjs` — Node's built-in test runner. Covers coordinate parsing
  and formatting, contig selection, feature-search ranking, indexed BED range
  reads, RNA mean/scale specs, and WGBS shared-CpG merging.
- `tests/test_*.py` — the standard-library `unittest` suite. Covers preflight
  format/interval validation, the new preflight flags and input bounds, WGBS
  index helpers, and the RepeatMasker index builder.

Run everything from the repository root (or from `web/` for the npm wrapper):

```sh
(cd web && npm test)
pixi run python -m unittest discover -s tests -p 'test_*.py' -v
```

`fixtures/preflight/synthetic.fa` and `synthetic.gtf` form a toy assembly with
annotations on both strands and features at contig boundaries. They match the
synthetic `atac_valid.narrowPeak` and `wgbs_valid.bedGraph` tracks in the same
directory. To derive sizes and check the tracks without writing indices into
the repository, run from the repository root:

```sh
fixture=tests/fixtures/preflight
scratch=$(mktemp -d)
pixi run samtools faidx --fai-idx "$scratch/synthetic.fa.fai" "$fixture/synthetic.fa"
cut -f1,2 "$scratch/synthetic.fa.fai" > "$scratch/chrom.sizes"
pixi run python scripts/preflight_tracks.py atac-narrowpeak "$fixture/atac_valid.narrowPeak" --chrom-sizes "$scratch/chrom.sizes"
pixi run python scripts/preflight_tracks.py wgbs-bedgraph "$fixture/wgbs_valid.bedGraph" \
  --chrom-sizes "$scratch/chrom.sizes" --ignore-contig lambda \
  --allow-header --allow-extra-columns
```

## Manual browser checks

The unit suite does not launch a browser. Before a release, exercise the
deployed site (or `npm run preview`) at both the root and repository subpath:

- Search for `SPG7`, select a result, and verify the locus, transcript arrows,
  and shared RNA y scale.
- Filter the contig picker; verify the disabled “Multiple contigs” entry stays
  disabled and selecting it shows a message rather than an error.
- Toggle ATAC/WGBS signal tracks, switch By condition / Replicates, and verify
  the URL flags round-trip.
- Zoom past 1 Mb for WGBS and RepeatMasker summaries, and past 5 Mb for the
  paused RNA state.
- Load the Hi-C page and verify range/CORS access from the deployed origin.
- Open the ShinyCell2 viewer and compare a marker gene with the source object.

The Pages workflow performs the automated range/CORS checks and the WGBS index
fingerprint checks; the scientific and accessibility checks remain a signed-off
release task in the architecture plan.

### SPG7 export in Chromium

With the local study assets prepared as described in [the web guide](../web/README.md),
start the development server with `npm --prefix web run dev`. In a second terminal
with Playwright and its Chromium browser installed, run:

```sh
node tests/spg7-browser.cjs http://127.0.0.1:5173/
```

Each case starts in a fresh browser context, searches for SPG7, selects
`mikado.scaffold_1G17`, enables GD RNA-seq and requests a PNG. The test checks a
normal download, recovery from two simulated truncated BigWig reads, and refusal
to export when the reads keep failing. The fault injection targets the current GD
files and checks that both faults occurred. Other remote tracks must be reachable.
