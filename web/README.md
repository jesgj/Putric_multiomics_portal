# Static portal and genome browser

`index.html` is the Vite entry point for the portal. From this directory, start the loopback-only development server:

```sh
npm ci
npm run dev
```

Run `npm run build` to build into `dist/`. For GitHub Pages under a repository subpath, use `npm run build -- --base=/REPOSITORY/`.

Open `/genome-browser/` on the development server to browse the local *Physalia utriculus* Dec23 assembly and E-MTAB-17264 ATAC-seq data.

1. Place the eight `ATAC_*.narrowPeak` and eight matching `ATAC_*.bw` files in `.tools/reviewer/downloads/E-MTAB-17264/`.
2. From the repository root, run `pixi run python scripts/prepare_genome_browser.py --zenodo`. This verifies the reference FASTA and GFF3, indexes the FASTA and annotations, and writes the gene search index under `.tools/genome-browser/`. For an offline build, place `genome.zip` at the repository root and omit `--zenodo`. Git ignores the archive.
3. Run `pixi run python scripts/prepare_condition_tracks.py --atac-only` to build the ATAC condition tracks from the local study data.
4. Try `scaffold_1:250000-500000` for ATAC and WGBS, search for `SPG7`, or enter `scaffold_1:28127-28150` to see individual reference bases. Switch between **By condition** and **Replicates** using the controls above the viewer.

The default ATAC view shows the arithmetic mean of the two RPGC coverage tracks, treating absent coverage as zero where the other replicate has signal. The mint bars show the intersection of the peak intervals covered by both replicates. The WGBS condition view averages the two exact fractions calculated from MethylDackel read counts, using only CpG intervals measured in both. The replicate view uses the original CpG percentage divided by 100. Both WGBS views use the same 0–1 vertical scale, retain measured zeros, and omit the lambda control contig.

The Vite development server serves local assets with byte ranges. The regular `npm run build` uses the synthetic demo. Add `?demo` to a study or development URL to switch to the demo.

## Build with study data

Run `npm run build:study` from `web/`. The build downloads and verifies the FASTA and GFF3 from [Zenodo 25089258](https://zenodo.org/records/25089258) and caches them under `.tools/zenodo/25089258/`. It generates the FASTA index, contig sizes, gene and exon BigBeds, and gene search index from those files. It uses the eight local ATAC narrowPeak files when available, or downloads them from BioStudies, then indexes them as BigBed. Both `.tools/` and `web/dist/` are ignored by Git.

The ATAC-seq and WGBS tentacle tracks display **TE** in both views. The input filenames retain the BioStudies **DZ** sample code.

To generate just the reference index and annotation assets, run `pixi run python scripts/prepare_genome_browser.py --zenodo --reference-only` from the repository root.

If the study requires reviewer access, set the build environment secret `ARRAYEXPRESS_REVIEWER_KEY` or use the existing local `.URLS_for_reviewers` file. The build uses the credential only for the BioStudies download.

For GitHub Pages, the browser streams the eight ATAC-seq replicate BigWigs directly from [BioStudies E-MTAB-17264](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17264). The condition view calculates coverage means from both streamed tracks. At broad zoom levels it combines BigWig summaries. To use a different ATAC mirror, set `VITE_ATAC_BASE_URL` to an HTTPS directory with the eight replicate files and four precomputed `ATAC_*_mean.bw` files.

### WGBS in GenomeSpy

Pages publishes five JSON indexes, one for each pair of replicates. At spans up to 1 Mb, GenomeSpy reads the necessary byte ranges directly from the ten original [BioStudies E-MTAB-17267 bedGraphs](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17267). **Data sources** in the sidebar links to the BioStudies records and the Zenodo deposit.

At spans above 1 Mb, including **Whole genome**, GenomeSpy uses the mean CpG methylation in 1 Mb bins from the indexes. Bins reset at each contig and the tooltip shows the number of measured CpGs contributing to each value. The condition overview uses only shared CpGs, just like the detail view. Wide views use the JSON indexes alone.

To regenerate the indexes, place the ten byte-identical `.bedGraph` files in `.tools/reviewer/downloads/E-MTAB-17267/` and prepare Dec23 `chrom.sizes` as above. Then run these commands from the repository root:

```sh
python3 scripts/index_wgbs.py
python3 scripts/index_wgbs.py --check-remote --origin https://jesgj.github.io
```

The manual Pages workflow checks all ten indexed files for HTTP 206, CORS, and a matching byte fingerprint before building. Select **GitHub Actions** as the Pages source to use that workflow.

For other genome browsers, `pixi run python scripts/cache_wgbs.py` generates or reuses the ten WGBS replicate BigWigs and five condition-mean BigWigs under `.tools/genome-browser/`, downloading any missing original bedGraphs. These are optional exports.

### Other study assets

Deploy `web/dist/` as the build artifact. It includes the FASTA index, annotations, ATAC peak BigBeds, and RNA-seq BigWigs. GenomeSpy streams the FASTA from Zenodo's public file API. Set `VITE_REFERENCE_FASTA_URL` only if mirroring the byte-identical FASTA.

The build verifies the 20 BigWigs in `data/rnaseq/` against the published [Zenodo checksums](https://doi.org/10.5281/zenodo.25089258) and includes them in the site artifact. The build reads these files from the checkout and verifies them offline.

All structures are selected by default. Change the **RNA-seq structures** selection and select **Apply** to refine what is shown. RNA-seq appears alongside any available ATAC-seq and WGBS tracks. **By condition** averages the two replicates for each strand within each structure, treating missing coverage as zero. At broad zoom levels the mean uses BigWig summaries. **Replicates** displays the four tracks for each selected structure separately.

RNA-seq coverage loads at spans of up to 5 Mb. Zooming out pauses the RNA-seq requests while keeping the selected structures.

Under **Optional annotations**, select promoter-proximal consensus ATAC peaks, distal consensus ATAC peaks, or RepeatMasker repeats, then select **Apply**. The first two tracks read the published BEDs directly from [Zenodo 25089258](https://zenodo.org/records/25089258). Their tooltips retain the original peak identifier, distance to the nearest primary TSS, and structure support from the BED name field.

RepeatMasker loads byte ranges from the original Zenodo BED at spans of up to 1 Mb. Its tooltip includes the repeat annotation and Kimura divergence. To regenerate its byte index, download the original `Physalia_utriculus.repeatmasker.kimura.bed` and run `python3 scripts/index_repeatmasker.py /path/to/Physalia_utriculus.repeatmasker.kimura.bed` after preparing Dec23 `chrom.sizes`. The script verifies the published checksum and coordinates. Restart the Vite development server if it was already running. The study build bundles the resulting JSON index when present.

Select **Open Hi-C viewer** on the portal to navigate to `/hic/` and load the study matrix. In development Vite serves byte ranges from the local study copy.

For GitHub Pages, set `hicMapUrl` in `public/config/atlas.json` to the approved HTTPS URL for the matrix. The host must respond to byte-range requests with HTTP 206 and allow requests from the Pages origin via CORS. Leave the matrix outside the Pages build. The site requests it only on the Hi-C viewer page.

`public/config/atlas.json` holds the release metadata, archive accessions, and independent Shiny application URL. Null fields are pending study or hosting inputs. The configured relative asset paths are reserved for the generated GenomeSpy specification, genome-wide search manifest, and public track manifest. Resolve them against the site base. Keep the search index independent of the records loaded into GenomeSpy's viewport.
