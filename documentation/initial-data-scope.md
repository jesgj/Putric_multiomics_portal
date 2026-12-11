# Initial and current genomic data scope

_Updated: 12 December 2026._

The first release covers the Dec23 reference and gene annotation, comparative
ATAC-seq and WGBS across colony structures, strand-specific bulk RNA-seq, the
gonodendron Hi-C contact map, and the gonodendron single-nucleus atlas. The
original prototype started with ATAC-seq, WGBS, and Hi-C; bulk RNA-seq, gene
models, feature search, and the single-nucleus viewer are now part of the same
portal.

| Assay | Source | Browser representation | Status |
| --- | --- | --- | --- |
| Reference assembly and annotation | Zenodo [25089258](https://zenodo.org/records/25089258), `v1.0` FASTA/GFF3 | FASTA index, `chrom.sizes`, gene/exon BigBeds, feature index | Integrated |
| Comparative ATAC-seq | ArrayExpress [E-MTAB-17264](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17264) | 8 replicate BigWigs (RPGC) and 8 narrowPeak files converted to BigBed; structure mean and shared-peak tracks | Integrated |
| Comparative WGBS | ArrayExpress [E-MTAB-17267](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17267) | 10 CpG bedGraphs streamed with JSON indexes; shared-CpG structure means at wide spans; optional mean BigWigs | Integrated |
| Comparative bulk RNA-seq | ArrayExpress [E-MTAB-17262](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17262) | 20 strand-specific CPM BigWigs bundled in the Pages build (Zenodo throttles multiple requests) | Integrated |
| Gonodendron Hi-C | ArrayExpress [E-MTAB-17439](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17439) | Juicebox.js reading the deposited `HiC_GD.hic` matrix | Integrated |
| Gonodendron single-nucleus RNA-seq | ArrayExpress [E-MTAB-17263](https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-17263) | ShinyCell2 application with the processed Seurat object | Live on Posit Connect Cloud |

## Structures and labels

The displayed structures are developing gastrozooids (DGZ), gastrozooids (GZ),
gonodendron (GD), pneumatophore (PN), and tentacles (TE). ATAC-seq and WGBS cover
DGZ, GD, GZ, and TE; WGBS additionally covers PN; bulk RNA-seq covers all five.
The archive and several source filenames use **DZ** for tentacle, which is
displayed as **TE**. See the [study manifests](../metadata/README.md) for the
sample-to-accession mapping.

## Coordinates and units

- The browser uses the Dec23 assembly and zero-based, half-open intervals
  internally. Human-readable loci are one-based, inclusive.
- ATAC BigWigs are RPGC-normalised coverage; narrowPeak files retain the original
  BED6+4 fields.
- WGBS bedGraphs store the CpG methylation percentage (`0–100`) in column 4,
  with methylated and unmethylated read counts in columns 5–6. The viewer
  displays methylation as a fraction (`0–1`) and excludes the `lambda` control
  contig.
- Bulk RNA-seq BigWigs are strand-specific CPM coverage. They are tracked in
  Git and bundled into the Pages build so the browser does not depend on
  Zenodo's request throttling; see the [web documentation](../web/README.md) for
  the mirror override.
- The Hi-C matrix is used as deposited; no resampling or normalization is
  performed by the portal.

## Access and provenance

ArrayExpress/BioStudies, ENA, and Zenodo remain the authoritative sources.
`metadata/assets.tsv` records source URLs, sizes, and available SHA-256
checksums. The portal streams the reference FASTA, ATAC/WGBS signal,
annotations, and Hi-C. The 20 RNA-seq BigWigs are tracked under `data/rnaseq/`
and bundled with Pages because Zenodo throttles concurrent range requests;
local `.tools/` copies are Git-ignored. Publication timing and data-use terms
are governed by the accessions, not by the MIT software license.
