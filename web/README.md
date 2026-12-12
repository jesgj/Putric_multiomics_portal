# Static portal and genome browser

`index.html` is the Vite entry point for the portal. The repository requires
Node.js 20.19 or newer (CI uses Node 24) and npm. Python preparation scripts use
the locked Pixi environment at the repository root.

## Quick start and tests

From this directory:

```sh
npm ci
npm run dev
npm test
npm run build
```

The development server binds to `127.0.0.1`. `npm test` runs the JavaScript
suite in `../tests/` with Node's built-in test runner. The demo build is
`npm run build`; `npm run preview` serves the built demo locally.

Python tests and preflight checks use the locked environment. Run them from the
repository root:

```sh
pixi run python -m unittest discover -s tests -p 'test_*.py' -v
```

`.github/workflows/validate.yml` runs on pull requests and pushes to `main` with
Node 24 and Python 3.12: it verifies the tracked RNA BigWig checksums, runs
`npm ci`, `npm test`, Python `unittest`, and a demo `npm run build`. `.github/workflows/pages.yml` is a manual deployment workflow.
It runs the same test suites, checks the public study endpoints for HTTP range
and CORS support, verifies the WGBS indexes, builds with study data, and deploys
to GitHub Pages. The workflow caches the raw reference FASTA/GFF3 and ATAC
narrowPeak inputs plus the prepared genome assets; caches are written only on
`main` after a successful build.

## Local study mode

Open `/genome-browser/` on the development server to browse the local
*Physalia utriculus* Dec23 assembly and study tracks.

1. For ATAC condition tracks, place the eight `ATAC_*.narrowPeak` files in
   `.tools/reviewer/downloads/E-MTAB-17264/`. The matching `ATAC_*.bw` files are
   needed for coverage. From the repository root, run:

   ```sh
   pixi run python scripts/prepare_genome_browser.py --zenodo
   pixi run python scripts/prepare_condition_tracks.py --atac-only
   ```

   The first command verifies the Zenodo reference FASTA and GFF3, indexes the
   FASTA and annotations, converts peaks to BigBed, and writes the gene search
   index under `.tools/genome-browser/`. For an offline build, place
   `genome.zip` at the repository root and omit `--zenodo`; Git ignores the
   archive. The second command creates the ATAC condition means and shared-peak
   BigBeds. Both scripts reuse valid outputs and accept `--force` where offered.

2. The 20 bulk RNA-seq BigWigs are tracked in `data/rnaseq/` and Vite serves
   them through the `__local` middleware. They are bundled with the Pages site
   because Zenodo throttles the many concurrent range requests. Set
   `VITE_RNA_BASE_URL` only when using a byte-identical mirror.

3. WGBS indexes are tracked in `web/wgbs-index/`. If you need to regenerate
   them, place the ten original `.bedGraph` files in
   `.tools/reviewer/downloads/E-MTAB-17267/` and run
   `python3 scripts/index_wgbs.py` from the repository root.

4. Try `scaffold_1:250000-500000` for ATAC and WGBS, search for `SPG7`, or enter
   `scaffold_1:28127-28150` to see individual reference bases. Switch between
   **By condition** and **Replicates** using the controls above the viewer.

The development server serves local assets with byte ranges. The regular
`npm run build` uses the synthetic demo. Add `?demo` to a study or development
URL to switch to the demo.

## Track calculations and controls

- **ATAC-seq.** The default condition view shows the arithmetic mean of the two
  RPGC coverage tracks, treating absent coverage as zero where the other
  replicate has signal. Mint bars show the intersection of peak intervals covered
  by both replicates. The shared RPGC scale can be fixed or switched to
  independent per-track scales; the warning reports clipping when a fixed scale
  is exceeded.
- **WGBS.** The condition view averages the two fractions calculated from
  MethylDackel read counts, using only CpG intervals measured in both. The
  replicate view uses the original CpG percentage divided by 100. Both views use
  a 0–1 vertical scale, retain measured zeros, and omit the `lambda` control
  contig. At spans above 1 Mb, the browser uses 1 Mb bin summaries from the JSON
  indexes; below that it reads the necessary byte ranges from the original
  bedGraphs.
- **RNA-seq.** RNA tracks start hidden unless the URL specifies a selection.
  Gold and pink show forward and reverse strand coverage in CPM.
  The selected structures are grouped under one shared y scale by default, so a
  tall track in one structure is directly comparable with the others. The
  **RNA-seq structures** controls and **Apply** button update the selection. RNA
  coverage loads at spans up to 5 Mb; zooming farther out pauses the requests
  while preserving the selection.
- **Optional annotations.** Promoter-proximal consensus peaks, distal consensus
  peaks, and RepeatMasker repeats are loaded from Zenodo. Their tooltips retain
  the original peak identifiers, distance to the nearest primary TSS, structure
  support, and Kimura divergence where available. RepeatMasker is limited to
  1 Mb spans.
- **Navigation and devices.** The locus field accepts a contig, a 1-based
  inclusive interval, a single position, a multi-contig interval such as
  `scaffold_1:1000-scaffold_2:2000`, or `*` for the whole genome. The contig
  picker is filterable and reports how many contigs match; the current contig
  stays visible even when it does not match the filter. A disabled "Multiple
  contigs" entry indicates a view that spans contigs. Wheel zoom is cooperative
  (Ctrl/⌘ + wheel over the tracks), so normal scrolling still works; on-screen
  pan/zoom buttons and keyboard focus support touch and keyboard users. Layout
  and controls are responsive on narrow screens.

The ATAC-seq and WGBS input filenames retain the BioStudies **DZ** sample code.
The RNA BigWig filenames and the browser display use **TE** in every view.

## Preflight checks

Run these from the repository root before converting or indexing a new download:

```sh
pixi run python scripts/preflight_tracks.py atac-narrowpeak \
  .tools/reviewer/downloads/E-MTAB-17264/ATAC_DGZ_1.narrowPeak \
  --chrom-sizes .tools/genome-browser/chrom.sizes

pixi run python scripts/preflight_tracks.py wgbs-bedgraph \
  .tools/reviewer/downloads/E-MTAB-17267/WGBS_DGZ_1_CpG.bedGraph \
  --chrom-sizes .tools/genome-browser/chrom.sizes \
  --ignore-contig lambda --allow-header --allow-extra-columns
```

`--ignore-contig NAME` is repeatable and excludes a control contig from
reference-size and failure checks. `--allow-header` skips track/browser header
lines without a non-data warning. `--allow-extra-columns` validates the first
four WGBS columns and ignores the additional MethylDackel methylated/unmethylated
columns without warning. The deposited WGBS files need all three options. The
ATAC narrowPeak scores sometimes exceed the conventional 0–1000 range; preflight
reports this without discarding the original scores. Use `--json` for a
machine-readable report or `--strict` to make warnings fail.

## Build with study data

Run `npm run build:study` from `web/`. The build downloads and verifies the FASTA
and GFF3 from [Zenodo 25089258](https://zenodo.org/records/25089258), caches them
under `.tools/zenodo/25089258/`, and generates the FASTA index, contig sizes,
gene and exon BigBeds, feature search index, and ATAC peak BigBeds. It uses local
ATAC narrowPeak files when available or downloads them from BioStudies. It also
verifies the 20 checked-in RNA BigWigs with `prepare_rnaseq.py --local-only` and
copies them into `dist/`. Both `.tools/` and `web/dist/` are ignored by Git.

For GitHub Pages, the browser streams the eight ATAC-seq replicate BigWigs
directly from [BioStudies E-MTAB-17264](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17264).
The condition view calculates coverage means from both streamed tracks. At broad
zoom levels it combines BigWig summaries. To use a different ATAC mirror, set
`VITE_ATAC_BASE_URL` to an HTTPS directory containing the eight replicate
`ATAC_*.bw` files; the browser computes condition means from them, so precomputed
mean files are not required.

The Pages artifact contains the portal, reference indexes, gene/peak BigBeds,
ATAC condition outputs, the WGBS indexes, and the 20 RNA-seq BigWigs (about 620 MB total, below the 1 GB Pages limit). It does not contain the reference
FASTA (streamed from Zenodo), WGBS bedGraphs, or the Hi-C matrix. The RNA files
are bundled deliberately because Zenodo throttles the browser's concurrent
range requests.

### WGBS in GenomeSpy

Pages publishes five JSON indexes, one for each pair of replicates. At spans up
to 1 Mb, GenomeSpy reads the necessary byte ranges directly from the ten
original [BioStudies E-MTAB-17267 bedGraphs](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17267).
**Data sources** in the sidebar links to the BioStudies records and the Zenodo
deposit.

At spans above 1 Mb, including **Whole genome**, GenomeSpy uses the mean CpG
methylation in 1 Mb bins from the indexes. Bins reset at each contig and the
tooltip shows the number of measured CpGs contributing to each value. The
condition overview uses only shared CpGs, just like the detail view. Wide views
use the JSON indexes alone.

To regenerate the indexes, place the ten byte-identical `.bedGraph` files in
`.tools/reviewer/downloads/E-MTAB-17267/` and prepare Dec23 `chrom.sizes` as
above. Then run these commands from the repository root:

```sh
python3 scripts/index_wgbs.py
python3 scripts/index_wgbs.py --check-remote --origin https://jesgj.github.io
```

`--force` rebuilds valid indexes. The manual Pages workflow checks all ten
indexed files for HTTP 206, CORS, and a matching byte fingerprint before
building. Select **GitHub Actions** as the Pages source to use that workflow.

For other genome browsers, `pixi run python scripts/cache_wgbs.py` generates or
reuses the ten WGBS replicate BigWigs and five condition-mean BigWigs under
`.tools/genome-browser/`, downloading any missing original bedGraphs. These are
optional exports; the portal itself streams the original bedGraphs.

### Other study assets

GenomeSpy streams the reference FASTA from Zenodo's public file API. Set
`VITE_REFERENCE_FASTA_URL` only for a byte-identical HTTPS mirror. The ATAC and
WGBS bases can be replaced with `VITE_ATAC_BASE_URL` and `VITE_WGBS_BASE_URL`
respectively; both must be HTTPS directories containing the same filenames.

RepeatMasker loads byte ranges from the original Zenodo BED at spans of up to
1 Mb. Its tooltip includes the repeat annotation and Kimura divergence. To
regenerate its byte index, download the original
`Physalia_utriculus.repeatmasker.kimura.bed` and run
`python3 scripts/index_repeatmasker.py /path/to/Physalia_utriculus.repeatmasker.kimura.bed`
after preparing Dec23 `chrom.sizes`. The script verifies the published checksum
and coordinates. Restart the Vite development server if it was already running.
The study build bundles the resulting JSON index when present.

Select **Open Hi-C viewer** on the portal to navigate to `/hic/`. In development
Vite prefers the local study matrix
`.tools/reviewer/downloads/E-MTAB-17439/HiC_GD.hic` when it exists. For GitHub
Pages, `hicMapUrl` in `public/config/atlas.json` holds the approved HTTPS URL.
The host must respond to byte-range requests with HTTP 206 and allow requests
from the Pages origin via CORS. Leave the matrix outside the Pages build.

## Configuration and development/production differences

`public/config/atlas.json` is fetched at runtime by the portal and Hi-C viewer.
It holds the release label, assembly ID, Hi-C map URL, the independent
single-nucleus application URL, all five study accessions, and an optional
release DOI. The configuration contains only these fields, with no reserved
asset-path placeholders.

| Setting | Default | Purpose |
| --- | --- | --- |
| `VITE_RNA_BASE_URL` | bundled `data/rnaseq/` files | Optional RNA BigWig mirror. A `/files/` base gets the `/content` suffix; a plain directory gets `filename` appended. Without it the Pages copy is used. |
| `VITE_ATAC_BASE_URL` | BioStudies E-MTAB-17264 | ATAC replicate BigWig mirror. Must contain the eight `ATAC_*.bw` files; condition means are calculated from them. |
| `VITE_WGBS_BASE_URL` | BioStudies E-MTAB-17267 | WGBS bedGraph mirror. Must contain the ten `WGBS_*_CpG.bedGraph` files. |
| `VITE_REFERENCE_FASTA_URL` | Zenodo record 25089258 | Byte-identical FASTA mirror. The `.fai` and `chrom.sizes` are generated from the same assembly. |
| local Hi-C | `hicMapUrl` in production | Development uses the local matrix automatically when present. |

Environment values are read at build time by Vite, so rebuild the study site
after changing a `VITE_*` variable. A custom ATAC mirror is also used during
local development; otherwise local ATAC files are used when the assets for the
current mode are present (replicate BigWigs for **Replicates**, mean/shared
outputs for **By condition**).

## License and data

The portal code and configuration are MIT-licensed; see the repository
[LICENSE](../LICENSE). The license does not cover study data, the reference
assembly, annotations, or the historical illustration. Data remain subject to
the ArrayExpress/BioStudies accessions, the Zenodo deposit terms, and the
original image source. See the [study manifests](../metadata/README.md) for
provenance and checksums.
