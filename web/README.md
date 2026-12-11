# Static portal and genome browser

`index.html` is the Vite entry point for the portal. From this directory, start the loopback-only development server:

```sh
npm ci
npm run dev
```

Run `npm run build` to build into `dist/`. For GitHub Pages under a repository subpath, use `npm run build -- --base=/REPOSITORY/`.

Open `/genome-browser/` on the development server to browse the local *Physalia utriculus* Dec23 assembly and E-MTAB-17264 ATAC-seq data.

1. Place `genome.zip` at the repository root and the eight `ATAC_*.narrowPeak` and eight matching `ATAC_*.bw` files in `.tools/reviewer/downloads/E-MTAB-17264/`.
2. From the repository root, run `pixi run python scripts/prepare_genome_browser.py`. This extracts the indexed FASTA, makes BigBed tracks from the annotation and peaks, and writes the gene search index under `.tools/genome-browser/`.
3. Place the ten `WGBS_*_CpG.bedGraph` files from E-MTAB-17267 in `.tools/reviewer/downloads/E-MTAB-17267/`. From the repository root, run `pixi run python scripts/prepare_wgbs.py` to generate their indexed BigWigs.
4. Run `pixi run python scripts/prepare_condition_tracks.py` to build the condition summaries from the local study data.
5. Try `scaffold_1:250000-500000` for ATAC and WGBS, search for `SPG7`, or enter `scaffold_1:28127-28150` to see individual reference bases. Switch between **By condition** and **Replicates** using the controls above the viewer.

The default ATAC view shows the arithmetic mean of the two RPGC coverage tracks, treating absent coverage as zero where the other replicate has signal. The mint bars show the intersection of the peak intervals covered by both replicates. The WGBS condition view averages the two exact fractions calculated from MethylDackel read counts, using only CpG intervals measured in both. The replicate view uses the original CpG percentage divided by 100. Both WGBS views use the same 0–1 vertical scale, retain measured zeros, and omit the lambda control contig. At broader zoom levels GenomeSpy displays BigWig summaries.

The Vite development server serves local assets with byte ranges. The regular `npm run build` uses the synthetic demo. Add `?demo` to a study or development URL to switch to the demo.

## Build with study data

Run `npm run build:study` from `web/`. The build downloads and verifies the FASTA and GFF3 from [Zenodo 25089258](https://zenodo.org/records/25089258) and caches them under `.tools/zenodo/25089258/`. It generates the FASTA index, contig sizes, gene and exon BigBeds, and gene search index from those files. It also downloads the eight narrowPeak files from BioStudies, indexes them as BigBed, and prepares ATAC and WGBS tracks using the local inputs above. Both `.tools/` and `web/dist/` are ignored by Git.

To generate just the reference index and annotation assets, run `pixi run python scripts/prepare_genome_browser.py --zenodo --reference-only` from the repository root.

If the study requires reviewer access, set the build environment secret `ARRAYEXPRESS_REVIEWER_KEY` or use the existing local `.URLS_for_reviewers` file. The build uses the credential only for the BioStudies download.

For GitHub Pages, host the generated WGBS BigWigs externally, then run:

```sh
VITE_WGBS_BASE_URL=https://data.example.org/wgbs/ \
npm run build:study -- --base=/REPOSITORY/
```

External hosts must support HTTP byte ranges and allow the Pages origin through CORS. `VITE_WGBS_BASE_URL` points to a directory containing the ten replicate `WGBS_*_CpG.bw` files and the five `WGBS_*_mean_CpG.bw` summary files and skips their build-time conversion. GenomeSpy streams the FASTA from Zenodo's public file API. Set `VITE_REFERENCE_FASTA_URL` only if mirroring the byte-identical FASTA. Deploy `web/dist/` as the build artifact. It includes the FASTA index, annotations, ATAC BigWigs, generated peak BigBeds, and the 20 verified RNA-seq BigWigs.

The build verifies the 20 BigWigs in `data/rnaseq/` against the published [Zenodo checksums](https://doi.org/10.5281/zenodo.25089258) and includes them in the site artifact. If a checked-in copy is absent, the preparation script downloads and verifies that file in the local Zenodo cache. If the combined site exceeds the GitHub Pages size limit, set `VITE_RNASEQ_BASE_URL` to an HTTPS directory that serves the same 20 BigWigs with byte ranges and CORS.

All structures are selected by default. Change the **RNA-seq structures** selection and select **Apply** to refine what is shown. RNA-seq appears alongside any available ATAC-seq and WGBS tracks. **By condition** averages the two replicates for each strand within each structure, treating missing coverage as zero. At broad zoom levels the mean uses BigWig summaries. **Replicates** displays the four tracks for each selected structure separately.

RNA-seq coverage loads at spans of up to 5 Mb. Zooming out pauses the RNA-seq requests while keeping the selected structures.

Select **Open Hi-C viewer** on the portal to navigate to `/hic/` and load the study matrix. In development Vite serves byte ranges from the local study copy.

For GitHub Pages, set `hicMapUrl` in `public/config/atlas.json` to the approved HTTPS URL for the matrix. The host must respond to byte-range requests with HTTP 206 and allow requests from the Pages origin via CORS. Leave the matrix outside the Pages build. The site requests it only on the Hi-C viewer page.

`public/config/atlas.json` holds the release metadata, archive accessions, and independent Shiny application URL. Null fields are pending study or hosting inputs. The configured relative asset paths are reserved for the generated GenomeSpy specification, genome-wide search manifest, and public track manifest. Resolve them against the site base. Keep the search index independent of the records loaded into GenomeSpy's viewport.
