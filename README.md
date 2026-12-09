# *Physalia utriculus* Multi-omics Atlas

<img src="web/public/images/physalia-engraving.webp" alt="Historical illustration of a Physalia utriculus colony" width="145" align="right">

The bluebottle is a colonial siphonophore. Its specialised zooids share a genome and perform different roles within the colony. This atlas accompanies a study of the molecular basis of that division of labour. It brings genomic annotations, tissue-level epigenomics, and gonodendron chromatin contacts and nuclear gene expression into three complementary viewers. [Study preprint](https://doi.org/10.64898/2026.08.01.742136)

**[Explore the gonodendron single-nucleus atlas](https://01a233bd-19ae-65a0-7b61-055e6ab784db.share.connect.posit.cloud/)**

## Atlas demo

Follow a search for `SPG7` in the genome browser, zoom into gonodendron Hi-C contacts on `scaffold_2`, and colour the single-nucleus UMAP by Seurat cluster. This 32-second walkthrough uses the study data and the published ShinyCell viewer.

https://github.com/user-attachments/assets/577f87b2-cb93-488c-9caa-42b014c3433a

## What the atlas covers

| View | Biological question | Data shown |
| --- | --- | --- |
| **Genome browser** · GenomeSpy | How do chromatin accessibility and CpG methylation vary across colony structures at the same locus? | Dec23 reference assembly and gene models, ATAC-seq coverage and called peaks across four structures, and CpG methylation across five structures. Each assay has two biological replicates per structure. |
| **Gonodendron contact map** · Juicebox.js | Which genomic regions make contact in the gonodendron, the reproductive structure of the colony? | One Hi-C contact matrix with navigation across scaffolds and a choice of resolutions. |
| **Gonodendron single-nucleus atlas** · ShinyCell2 | Which annotated cell populations express a gene of interest? | A UMAP of 5,573 nuclei with 14 annotated populations, 19 Seurat clusters, and controls for comparing RNA expression. |

The genome browser uses the **Dec23** coordinate system, which spans 5,236 scaffolds and approximately 3.12 Gb. Both epigenomic assays cover developing gastrozooids (DGZ), gastrozooids (GZ), gonodendron (GD), and tentacles (TE, labelled DZ in the archive). WGBS also covers the pneumatophore (PN). Search for `SPG7` to see an annotated locus and compare tracks across structures or between replicates. [Study preprint](https://doi.org/10.64898/2026.08.01.742136)

## How to read the genomic tracks

- **ATAC-seq** shows accessibility as RPGC-normalised coverage. The structure-level track averages the two replicates. Shared peak bars mark genomic intervals covered by called peaks in both replicates.
- **Whole-genome bisulfite sequencing (WGBS)** shows CpG methylation as a fraction from 0 to 1. The structure-level track averages replicate fractions only at CpGs measured in both. A measured zero is retained.

The [web documentation](web/README.md) describes the track calculations and coordinate conventions. The [single-nucleus annotation table](shinycell2/cell-types.csv) records the figure labels and colours used by the expression viewer.

## Data and citation

| Assay | ArrayExpress accession |
| --- | --- |
| Comparative ATAC-seq | [E-MTAB-17264](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17264) |
| Comparative WGBS | [E-MTAB-17267](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17267) |
| Gonodendron Hi-C | [E-MTAB-17439](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17439) |
| Gonodendron single-nucleus RNA-seq | [E-MTAB-17263](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17263) |

**Cite the study.** González-Rajal Á, D’Araujo TY, Ovchinnikov V, García-Junco Alcalá JL, et al. (2026). *Integrative genomics of the siphonophore Physalia utriculus reveals the regulatory logic of colonial division of labour and the molecular basis of venom activity*. [bioRxiv preprint](https://doi.org/10.64898/2026.08.01.742136)

## Portal availability

The single-nucleus viewer is live on Posit Connect Cloud. The public portal on GitHub Pages is pending. Implementation and deployment details are in the [web documentation](web/README.md) and [ShinyCell2 documentation](shinycell2/README.md).

Illustration adapted from the Freshwater and Marine Image Bank, University of Washington. [Charles Bevalet, 1868](https://commons.wikimedia.org/wiki/File:FMIB_50115_Physalia_utriculus_(Eschscholtz).jpeg)
