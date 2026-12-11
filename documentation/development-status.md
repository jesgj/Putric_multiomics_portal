# Multi-omics Atlas development status

_Last updated: 12 December 2026._

## Current state

The three viewers and the static portal are implemented. The gonodendron
single-nucleus viewer is live on Posit Connect Cloud. GitHub Pages deployment is
manual (`workflow_dispatch`) and has not yet been published; the first public
deployment and production smoke test remain release tasks. GenomeSpy and
Juicebox.js run from the static site. RNA BigWigs are bundled with the site;
the reference FASTA, ATAC/WGBS signal, annotations, and Hi-C stream from Zenodo
and BioStudies.

## Available now

- **Genome browser** — Dec23 reference and gene models, genome-wide feature
  search, ATAC-seq coverage and shared peaks, WGBS CpG methylation, strand-specific
  bulk RNA-seq, and optional promoter, distal-element, and RepeatMasker tracks.
  The browser has a filterable contig picker, whole-genome and multi-contig
  navigation, a shared RNA-seq y scale, and responsive pan/zoom controls.
- **Hi-C viewer** — the deposited gonodendron `HiC_GD.hic` matrix loaded with
  Juicebox.js, with local development access and a configurable public URL.
- **Single-nucleus viewer** — the ShinyCell2 gonodendron application, live at
  <https://01a233bd-19ae-65a0-7b61-055e6ab784db.share.connect.posit.cloud/>.
- **Portal configuration and metadata** — the four primary ArrayExpress
  accessions plus the bulk RNA-seq accession are recorded in
  `web/public/config/atlas.json`; structures, samples, and source assets are
  populated under `metadata/`. The code is MIT-licensed, with a `CITATION.cff`
  for the atlas and the study preprint.

## Validation, CI, and hosting

- `.github/workflows/validate.yml` runs on pull requests and pushes to `main`:
  verifies the tracked RNA BigWig checksums, uses Node 24/Python 3.12, runs
  `npm ci`, `npm test`, Python `unittest`, and a demo `npm run build`.
- `.github/workflows/pages.yml` is manual. It runs the web and Python tests,
  checks the public FASTA/GFF, ATAC, WGBS, promoter, and Hi-C endpoints for CORS
  and byte ranges, verifies the WGBS indexes, builds the study site, and deploys
  to GitHub Pages. It caches the raw reference FASTA/GFF3 and ATAC narrowPeak
  inputs and the prepared genome assets; caches are written only on `main` after
  a successful build.
- Tests cover the coordinate parser and navigation helpers, indexed BED and
  remote-range readers, RNA shared-scale behavior, the WGBS index helpers, and
  the preflight options. Run them with:

  ```sh
  (cd web && npm test)
  pixi run python -m unittest discover -s tests -p 'test_*.py' -v
  ```

- The 20 bulk RNA-seq BigWigs are intentionally tracked in Git and copied into
  the Pages artifact. Zenodo throttles the many concurrent range requests the
  browser makes, so the viewer loads these files from the Pages origin instead.
  `prepare_rnaseq.py --local-only` verifies every file against the published
  checksums before the build; `VITE_RNA_BASE_URL` can point to a byte-identical
  mirror. The resulting Pages artifact is about 620 MB, below the 1 GB limit.
- The Pages artifact contains the portal, reference indexes, gene/peak BigBeds,
  RNA BigWigs, and WGBS indexes. It does not contain WGBS bedGraphs or the Hi-C
  matrix; those stream from BioStudies or a configured mirror.

## Completed milestones

The repository now has a working Vite portal, GenomeSpy browser, and Juicebox.js
viewer; a tested ShinyCell2 build; validated ATAC/WGBS/Hi-C source files; a
prepared Dec23 reference index; and automation for tests and deployment. The
original local-only phase described in earlier status notes is over. The
remaining work is release operations rather than core viewer construction.

## Pending before the public release

- Run the manual Pages workflow and test the deployed site from outside the
  development network, including the repository subpath and all remote range
  requests.
- Confirm the ArrayExpress/BioStudies release timing and any remaining embargo
  with the study authors and archives.
- Record the final release label/DOI in `web/public/config/atlas.json`; the
  `release` and `releaseDoi` fields are intentionally null until then.
- Rebuild the ShinyCell2 bundle from the finalized analysis object if the object
  changes, record its version, and confirm the public URL remains stable.
- Complete the final scientific and accessibility validation described in the
  architecture plan's release gate.

## Local files and access

Reviewer links remain in `.URLS_for_reviewers` (Git-ignored). Downloaded source
files are under `.tools/reviewer/downloads/`; the 20 RNA BigWigs are tracked
under `data/rnaseq/` and are intentionally included in the Pages build. The
authoritative sources remain the ArrayExpress/BioStudies accessions and the
Zenodo deposit.

See the [architecture plan](../multiomics_atlas_architecture_and_implementation_plan.md),
[initial data scope](initial-data-scope.md), and [web documentation](../web/README.md).
