# Study manifests

These tables describe the structures, archived samples, and source assets used by
the atlas. They were compiled from the public ArrayExpress/BioStudies sample
tables and the Zenodo deposit, with one local checksum pass over the source files.
The manifests are informational: the portal reads viewer assets and
`web/public/config/atlas.json`, not these TSV files directly.

## Files

- `structures.tsv` — the five displayed structures. `TE` is the display label;
  the archive and many source filenames use `DZ` for tentacle. `archive_code`
  records that mapping.
- `samples.tsv` — 28 source samples: 8 ATAC-seq, 10 WGBS, and 10 bulk RNA-seq.
  `source_accession` is the study accession; `archive_sample_accession` is the
  ENA sample (`ERS…`) and `archive_run_accession` is the ENA run (`ERR…`).
  Replicate numbers are the `_1`/`_2` suffix used in the source filenames.
- `assets.tsv` — 52 source assets: 20 bulk RNA-seq BigWigs, 10 WGBS CpG
  bedGraphs, 8 ATAC-seq narrowPeak files, 8 ATAC-seq BigWigs, the gonodendron
  Hi-C matrix, and 5 reference/annotation files from Zenodo. `asset_id` is a
  stable local identifier; `source_accession` identifies the archive or DOI.
  `path` is intentionally blank for source files that are not tracked in Git;
  the 20 RNA BigWigs are tracked under `data/rnaseq/` and also have source URLs.
  Use `url` for retrieval.

## Conventions and provenance

- `assembly_id` is `Dec23` for genomic assets. The reference FASTA and GFF3 are
  the `v1.0` files in [Zenodo record 25089258](https://zenodo.org/records/25089258).
- WGBS `units` are the deposited bedGraph percentage (`0–100`), not a fraction.
  The viewer divides by 100 or uses the shared-CpG fraction calculated from the
  methylated/unmethylated columns. `lambda` is a control contig and is excluded
  from browser tracks.
- ATAC BigWigs are RPGC-normalised coverage. The narrowPeak files are BED6+4;
  the portal converts them to BigBed for display. Original scores are retained
  where the schema allows.
- RNA-seq BigWigs are strand-specific (`fwd`/`rev`) CPM coverage. They are
  tracked under `data/rnaseq/` and bundled into the Pages build because Zenodo
  throttles the browser's many concurrent range requests. `VITE_RNA_BASE_URL`
  can point to a byte-identical mirror.
- Hi-C is the deposited Juicebox-compatible `HiC_GD.hic` matrix in E-MTAB-17439.
- `release_status` is `public` for the open Zenodo deposit and `deposited` for
  ArrayExpress/BioStudies source files. Publication timing, terms, and any
  remaining embargo are controlled by those accessions and the study authors.
- Sizes in `size_bytes` are exact byte counts. SHA-256 values were computed once
  on 2026-12-11 from local copies whose sizes match the archive listings. Empty
  SHA-256 cells mean the file was not available locally for hashing; they are
  not placeholders for an unverified zero. Zenodo publishes MD5 checksums, not
  SHA-256; recorded values come from the single local pass over every source
  file that was available, including the RNA, ATAC, WGBS, Hi-C, reference, and
  RepeatMasker files. The three Zenodo files without a local copy (GFF3,
  promoter BED, and distal-element BED) have blank SHA-256 cells.
- Derived browser assets are not listed individually: ATAC mean/shared-peak
  BigBeds, WGBS mean BigWigs, the five WGBS JSON indexes, `features.json`,
  `chrom.sizes`, and the FASTA index are reproducible with the scripts under
  `../scripts/`. They are preparation outputs, not new study data.

## Updating

1. Add or change source rows only after confirming the archive file and its
   accession. Do not invent missing sizes or checksums.
2. Compute checksums in one pass, for example:
   `sha256sum path/to/file1 path/to/file2`.
3. Keep `structure_id` values consistent across all three manifests and update
   `web/public/config/atlas.json` when an accession changes.
4. Do not add reviewer keys, private URLs, or internal storage credentials to
   these files or to the public build.
