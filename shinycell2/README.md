# Gonodendron single-nucleus viewer

The gonodendron viewer is live on Posit Connect Cloud:
<https://01a233bd-19ae-65a0-7b61-055e6ab784db.share.connect.posit.cloud/>.
This README covers rebuilding and running the application locally.

From `shinycell2/`, restore the project library with `renv::restore()` if needed. Building `hdf5r` from source requires the HDF5 development library and its `h5cc` helper.

```sh
Rscript build.R
Rscript -e 'shiny::runApp("runtime-assets", host = "127.0.0.1", port = 43148)'
```

Open <http://127.0.0.1:43148/>. The default build reads
`../sn_rnaseq/putric_gd_seurat_obj_shinycell2.rds` and generates the Shiny app in
`runtime-assets/`. For a new build alongside an existing one, pass the input
RDS and a new output directory to `build.R`.

The viewer uses the RNA `data` layer, the original 2D UMAP, the
`clust_annot` cell-type labels, and `seurat_clusters`. Keep the generated
files together so Shiny can read their relative paths.

The RNA selectors search both annotated names and stable IDs. Each result
shows its ID to distinguish genes with the same name. The bubble plot and
heatmap accept IDs and unambiguous annotated names in their gene list.

The build applies the atlas theme from `theme/`. The return link points to
[the portal](https://jesgj.github.io/Putric_multiomics_portal/) by default.
Set `ATLAS_PORTAL_URL` to override the destination or leave it explicitly empty to hide the link.

The build reads the figure labels directly from the `clust_annot` factor
in the RDS and matches each level to its named color in
`misc$cell_type_colors`. Custom input files must provide both fields.
`cell-types.csv` documents the original mapping and the colors sampled
from the figure legend.

## Validation, CI, and deployment

`build.R` validates that the input is a Seurat object with the `RNA` assay,
the `data` layer, the `umap` reduction, and the required metadata fields before
generating files. There is no automated R test suite; run the build and open the
generated application when changing the theme or input object. The GitHub
Actions workflows validate the web and Python components and do not build the
Shiny application. Rebuild `runtime-assets/` before deploying a changed object
and keep the generated files together so Shiny can resolve their relative paths.
`runtime-assets/` and the local `renv` library are Git-ignored.

The application code follows the repository's MIT license. The single-nucleus
data and derived HDF5 bundle remain subject to the E-MTAB-17263 accession and the
study's data-use terms; do not redistribute them under the code license. See the
[root README](../README.md) for the study citation and data accessions.
