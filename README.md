# *Physalia utriculus* Multi-omics Atlas

<img src="web/public/images/physalia-engraving.webp" alt="Historical illustration of a Physalia utriculus colony" width="145" align="right">

The bluebottle is a colonial siphonophore. Its specialised zooids share a genome and perform different roles within the colony. This atlas accompanies a study of the molecular basis of that division of labour. It brings genomic annotations, tissue-level epigenomics, and gonodendron chromatin contacts and nuclear gene expression into three complementary viewers. [Study preprint](https://doi.org/10.64898/2026.08.01.742136)

**[Explore the gonodendron single-nucleus atlas](https://01a233bd-19ae-65a0-7b61-055e6ab784db.share.connect.posit.cloud/)**

## Atlas demo

Follow a search for `SPG7` in the genome browser, zoom into gonodendron Hi-C contacts on `scaffold_2`, and colour the single-nucleus UMAP by Seurat cluster. This 32-second walkthrough uses the study data and the published ShinyCell2 viewer.

https://github.com/user-attachments/assets/577f87b2-cb93-488c-9caa-42b014c3433a

## What the atlas covers

| View | Biological question | Data shown |
| --- | --- | --- |
| **Genome browser** · GenomeSpy | How do chromatin accessibility, CpG methylation, and gene expression vary across colony structures at the same locus? | Dec23 reference assembly and gene models, ATAC-seq coverage and called peaks, CpG methylation, and strand-specific bulk RNA-seq across the study structures. Each assay has two biological replicates per structure. |
| **Gonodendron contact map** · Juicebox.js | Which genomic regions make contact in the gonodendron, the reproductive structure of the colony? | One Hi-C contact matrix with navigation across scaffolds and a choice of resolutions. |
| **Gonodendron single-nucleus atlas** · ShinyCell2 | Which annotated cell populations express a gene of interest? | A UMAP of 5,573 nuclei with 14 annotated populations, 19 Seurat clusters, and controls for comparing RNA expression. |

The genome browser uses the **Dec23** coordinate system, which spans 5,236 scaffolds and approximately 3.12 Gb. ATAC-seq and WGBS cover developing gastrozooids (DGZ), gastrozooids (GZ), gonodendron (GD), and tentacles (TE, labelled DZ in the archive). WGBS also covers the pneumatophore (PN), and bulk RNA-seq covers all five structures. Search for `SPG7` to see an annotated locus and compare tracks across structures or between replicates. [Study preprint](https://doi.org/10.64898/2026.08.01.742136)

## How to read the genomic tracks

- **ATAC-seq** shows accessibility as RPGC-normalised coverage. The structure-level track averages the two replicates. Shared peak bars mark genomic intervals covered by called peaks in both replicates. The ATAC scale control can fix the shared axis or switch to per-track scales.
- **Whole-genome bisulfite sequencing (WGBS)** shows CpG methylation as a fraction from 0 to 1. The structure-level track averages replicate fractions only at CpGs measured in both. A measured zero is retained.
- **Bulk RNA-seq** shows strand-specific CPM coverage. Gold and pink distinguish forward and reverse strands. Selected RNA tracks share one y scale by default so structures can be compared without misleading rescaling; use the RNA-seq structure controls to add or remove structures.
- **Navigation** accepts a contig, a 1-based inclusive interval, a single position, a multi-contig interval, or `*` for the whole genome. The filterable contig picker keeps large fragmented assemblies manageable, and the on-screen pan/zoom controls work alongside mouse, keyboard, and touch input.

The [web documentation](web/README.md) describes the track calculations, coordinate conventions, development/production configuration, and CI in more detail. The [single-nucleus annotation table](shinycell2/cell-types.csv) records the figure labels and colours used by the expression viewer.

## Data and citation

| Assay | ArrayExpress accession |
| --- | --- |
| Comparative ATAC-seq | [E-MTAB-17264](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17264) |
| Comparative WGBS | [E-MTAB-17267](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17267) |
| Comparative bulk RNA-seq | [E-MTAB-17262](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17262) |
| Gonodendron Hi-C | [E-MTAB-17439](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17439) |
| Gonodendron single-nucleus RNA-seq | [E-MTAB-17263](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17263) |

The Dec23 reference FASTA, gene annotation, bulk RNA-seq BigWigs, and regulatory-element tracks are deposited at [Zenodo 25089258](https://doi.org/10.5281/zenodo.25089258) (CC BY 4.0). The 20 RNA-seq BigWigs are also checked into the repository and bundled with the Pages site; Zenodo throttles the many concurrent range requests the browser makes, so the viewer loads them locally. `VITE_RNA_BASE_URL` can select a byte-identical mirror. See the [metadata manifests](metadata/README.md) for sample and asset-level provenance, sizes, and checksums.

**Cite the study.** González-Rajal Á, D’Araujo TY, Ovchinnikov V, García-Junco Alcalá JL, et al. (2026). *Integrative genomics of the siphonophore Physalia utriculus reveals the regulatory logic of colonial division of labour and the molecular basis of venom activity*. [bioRxiv preprint](https://doi.org/10.64898/2026.08.01.742136)

Citation metadata for the atlas and software is in [CITATION.cff](CITATION.cff).

## Development and validation

The portal and genome browser live in [`web/`](web/README.md). From a clean checkout:

```sh
cd web
npm ci
npm run dev     # local development at 127.0.0.1
npm test        # JavaScript tests
npm run build   # demo build
```

From the repository root, Python checks and tests use the locked Pixi
environment:

```sh
pixi run python -m unittest discover -s tests -p 'test_*.py' -v
pixi run python scripts/preflight_tracks.py wgbs-bedgraph PATH_TO_FILE \
  --chrom-sizes .tools/genome-browser/chrom.sizes \
  --ignore-contig lambda --allow-header --allow-extra-columns
```

`--ignore-contig` is repeatable; `--allow-header` accepts track/browser header
lines; and `--allow-extra-columns` validates the first four WGBS columns while
allowing the MethylDackel methylated/unmethylated columns. The observed WGBS
files require all three flags. Pull requests and pushes to `main` run
`.github/workflows/validate.yml` with Node 24 and Python 3.12, including the
tracked RNA BigWig checksum check, `npm test`, Python `unittest`, and a demo
build. GitHub Pages deployment is a
manual workflow: it reruns the tests, verifies remote range/CORS behavior and the
WGBS indexes, caches the reference/ATAC inputs and prepared genome assets, and
builds the study site. The RNA-seq BigWigs are included in the Pages artifact
(about 620 MB in total, below the 1 GB Pages limit) so the browser does not
depend on Zenodo request throttling. WGBS bedGraphs and the Hi-C matrix are not
bundled; those stream from BioStudies or a configured mirror.

## Portal availability

The single-nucleus viewer is live on Posit Connect Cloud. The public portal on
GitHub Pages is ready to deploy but has not yet been published; deployment is
manual. Implementation and deployment details are in the [web documentation](web/README.md) and [ShinyCell2 documentation](shinycell2/README.md).

## License

The atlas source code and configuration are released under the [MIT License](LICENSE), copyright © 2026 The Physalia utriculus Atlas contributors.

The MIT license does **not** cover the study data, reference assembly, gene annotation, third-party annotations, or the historical illustration. Data rights and reuse terms are governed by the ArrayExpress/BioStudies accessions, the Zenodo deposit, and the original image source. Cite the study and the relevant data deposit when reusing data.

Illustration adapted from the Freshwater and Marine Image Bank, University of Washington. [Charles Bevalet, 1868](https://commons.wikimedia.org/wiki/File:FMIB_50115_Physalia_utriculus_(Eschscholtz).jpeg)
