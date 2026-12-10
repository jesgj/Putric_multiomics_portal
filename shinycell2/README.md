# Gonodendron single-nucleus viewer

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

The build applies the atlas theme from `theme/`. Set `ATLAS_PORTAL_URL`
in the Shiny process to show a return link to the portal.

The build reads the figure labels directly from the `clust_annot` factor
in the RDS and matches each level to its named color in
`misc$cell_type_colors`. Custom input files must provide both fields.
`cell-types.csv` documents the original mapping and the colors sampled
from the figure legend.
