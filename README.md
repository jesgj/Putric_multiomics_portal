# *Physalia utriculus* Multi-omics Data Portal

<img src="web/public/images/physalia-engraving.webp" alt="Historical illustration of a Physalia utriculus colony" width="145" align="right">

The *Physalia utriculus* Multi-omics Data Portal lets you explore the bluebottle’s reference genome and compare gene expression and DNA methylation across five colony structures. Chromatin accessibility data are available for four of them. For the gonodendron, the reproductive cluster of the colony, you can also explore chromatin contacts with Hi-C and compare gene expression across cell populations with single-nucleus RNA-seq.

The portal accompanies the [bioRxiv preprint by González-Rajal et al. (2026)](https://www.biorxiv.org/content/10.64898/2026.08.01.742136v1). The study investigates how zooids that share a genome specialise in different tasks within the colony and how the molecular components of bluebottle venom affect cells.

**[Watch the portal demo](#portal-demo)** · **[Open the gonodendron single-nucleus RNA-seq viewer](https://01a233bd-19ae-65a0-7b61-055e6ab784db.share.connect.posit.cloud/)**

## Sampling design

Each number is the count of biological replicates for that structure and assay. The [sample table](metadata/samples.tsv) links each replicate to its archive sample and sequencing run.

| Colony structure | Code | ATAC-seq | WGBS | Bulk RNA-seq |
| --- | --- | ---: | ---: | ---: |
| Developing gastrozooid | DGZ | 2 | 2 | 2 |
| Mature gastrozooid | GZ | 2 | 2 | 2 |
| Gonodendron | GD | 2 | 2 | 2 |
| Tentacle | TE | 2 | 2 | 2 |
| Pneumatophore | PN | — | 2 | 2 |

The study includes no ATAC-seq samples for the pneumatophore. Tentacle samples appear as `DZ` in the ATAC-seq and WGBS archives and as `TE` in the portal and bulk RNA-seq files.

## Comparing a locus across structures

The genome browser uses the *P. utriculus* **v1.0** assembly (Dec23 coordinates, approximately 3.12 Gb across 5,236 scaffolds). Search for `SPG7` and choose **`mikado.scaffold_1G17`** on `scaffold_1`. The other match is on `scaffold_97`. [Open the example region with gonodendron RNA-seq](https://jesgj.github.io/Putric_multiomics_portal/genome-browser/?locus=scaffold_1%3A8759-124965&rna=GD). Gene arrows run from 5′ to 3′ and blocks mark exons.

For a developmental comparison, select developing and mature gastrozooids (DGZ and GZ). Compare RNA coverage on the transcribed strand, then examine accessibility near the 5′ end and methylation across the gene body. Switch to **Replicates** to see whether both samples support the pattern.

- **Chromatin accessibility (ATAC-seq).** The structure track shows mean RPGC-normalised coverage. Shared peaks mark intervals where peak calls overlap in both replicates. Use a shared vertical scale to compare signal heights across structures. Optional tracks distinguish promoter-proximal and distal peaks and show RepeatMasker annotations.
- **DNA methylation (WGBS).** At spans of 1 Mb or less, each CpG has a methylation fraction from 0 to 1. The structure track averages the two fractions only where both replicates measured the CpG. A measured zero counts as unmethylated. A missing measurement contributes no value. Wider views, including **Whole genome**, show mean methylation in 1 Mb bins.
- **Bulk RNA-seq.** Forward and reverse tracks show strand-specific coverage in counts per million (CPM). The shared vertical scale allows comparison across structures. Differences in bulk signal can reflect both changes in cell composition and changes in expression within a cell population.

## From tissue to nuclei in the gonodendron

The **Hi-C contact map** shows contact frequencies within and between scaffolds in the gonodendron. Compare the same region at several resolutions to distinguish broad patterns from local contacts. A contact alone does not establish a regulatory interaction.

The **single-nucleus RNA-seq dataset** contains 5,573 nuclei, 19 Seurat clusters and 14 annotated populations. For a gene expressed in bulk gonodendron RNA-seq, examine its distribution across the UMAP and compare populations such as germline progenitors, gonadal support cells and venom-associated cells. The [annotation table](shinycell2/cell-types.csv) maps the original population names to the labels used in the figures.

<a id="atlas-demo"></a>

## Portal demo

Watch the full walkthrough below (1 min 37 s, English captions).

https://github.com/user-attachments/assets/57580e20-6779-474d-85e9-6c24f9e92db8

1. **Genome browser** — Select **GD** under **RNA-seq structures**, click **Apply**, then search for `SPG7` and select `mikado.scaffold_1G17`. Compare strand-specific RNA coverage with accessibility and methylation. Open **Track colors** to customize the plot before exporting it.
2. **Single-nucleus RNA-seq** — Explore the gonodendron UMAP by cell type. Choose **Seurat cluster** to see how the same nuclei group by cluster.
3. **Hi-C contact map** — Start with the whole genome, enter `scaffold_2`, adjust the color threshold and zoom in along the diagonal.

## Data and citation

| Assay | ArrayExpress accession |
| --- | --- |
| Comparative ATAC-seq | [E-MTAB-17264](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17264) |
| Comparative WGBS | [E-MTAB-17267](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17267) |
| Comparative bulk RNA-seq | [E-MTAB-17262](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17262) |
| Gonodendron Hi-C | [E-MTAB-17439](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17439) |
| Gonodendron single-nucleus RNA-seq | [E-MTAB-17263](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17263) |

[Zenodo 25089258](https://doi.org/10.5281/zenodo.25089258) provides the reference genome (`Physalia_utriculus.genome.v1.0.fasta`), gene models (`Physalia_utriculus.annotation.v1.0.gff3`), strand-specific RNA-seq coverage, promoter-proximal and distal ATAC peaks, and RepeatMasker annotations with Kimura divergence. The [asset table](metadata/assets.tsv) records file provenance and checksums.

**Cite the study.** González-Rajal Á, D’Araujo TY, Ovchinnikov V, García-Junco Alcalá JL, et al. (2026). *Integrative genomics of the siphonophore Physalia utriculus reveals the regulatory logic of colonial division of labour and the molecular basis of venom activity*. [bioRxiv preprint](https://doi.org/10.64898/2026.08.01.742136)

Citation metadata for the portal and software is in [CITATION.cff](CITATION.cff).

## License

The portal source code and configuration are released under the [MIT License](LICENSE), copyright © 2026 The Physalia utriculus Atlas contributors.

The MIT license does **not** cover the study data, reference assembly, gene annotation, third-party annotations, or the historical illustration. Data rights and reuse terms are governed by the ArrayExpress/BioStudies accessions, the Zenodo deposit, and the original image source. Cite the study and the relevant data deposit when reusing data.

Illustration adapted from the Freshwater and Marine Image Bank, University of Washington. [Charles Bevalet, 1868](https://commons.wikimedia.org/wiki/File:FMIB_50115_Physalia_utriculus_(Eschscholtz).jpeg)
