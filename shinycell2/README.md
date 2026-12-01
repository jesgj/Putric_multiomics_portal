# Gonodendron single-nucleus viewer

From `shinycell2/`, restore the project library with `renv::restore()` if needed. Building `hdf5r` from source requires the HDF5 development library and its `h5cc` helper.

```sh
Rscript build.R
Rscript -e 'shiny::runApp("runtime-assets", host = "127.0.0.1", port = 43148)'
```

Open <http://127.0.0.1:43148/>. The default build reads
`../sn_rnaseq/putric_gd_seurat_obj.rds` and generates the Shiny app in
`runtime-assets/`. For a new build alongside an existing one, pass the input
RDS and a new output directory to `build.R`.

The viewer uses the RNA `data` layer, the original 2D UMAP, the
`clust_annot` cell-type labels, and `seurat_clusters`. Keep the generated
files together so Shiny can read their relative paths.

The build applies the atlas theme from `theme/`. Set `ATLAS_PORTAL_URL`
in the Shiny process to show a return link to the portal.

`cell-types.csv` maps the source annotations to the figure's labels and
population IDs. The mapping follows the positions in the source UMAP. Colors
were sampled from the figure's legend. The build applies this mapping to the
viewer metadata in memory, and the 19 Seurat clusters remain available as a
separate grouping.
