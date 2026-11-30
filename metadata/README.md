# Study manifests

The TSV files contain headers ready for the P0 inventory. Use `structure_id` consistently across all three manifests. Record one biological replicate identifier per sample and document the aggregation method for derived structure-level assets. Use stable `asset_id` values and record the assembly and annotation versions, processing, source accession, file size in bytes, and SHA-256 for each applicable asset.

Use `path` for a relative preparation path and `url` for a public asset endpoint when available. Generate `web/public/data/track-manifest.tsv` from the approved release's genomic tracks and public fields. Keep internal storage paths and unpublished inventory outside the public build.
