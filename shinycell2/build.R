# Run from shinycell2/ so R activates the project library.
args <- commandArgs(trailingOnly = TRUE)
if (length(args) > 2L) {
    stop("Usage: Rscript build.R [input.rds] [output-directory]")
}
input <- if (length(args) >= 1L) args[[1L]] else "../sn_rnaseq/putric_gd_seurat_obj.rds"
output <- if (length(args) == 2L) args[[2L]] else "runtime-assets"
if (file.exists(output)) {
    stop("Choose a new output directory: ", output)
}

loadNamespace("Seurat")
obj <- readRDS(input)
labels <- c(
    clust_annot = "Cell type",
    seurat_clusters = "Seurat cluster",
    nCount_RNA = "RNA UMI count",
    nFeature_RNA = "Detected genes"
)
fields <- names(labels)
stopifnot(
    inherits(obj, "Seurat"),
    all(fields %in% names(obj[[]])),
    "RNA" %in% SeuratObject::Assays(obj),
    "data" %in% SeuratObject::Layers(obj[["RNA"]]),
    "umap" %in% SeuratObject::Reductions(obj)
)

cell_types <- read.csv("cell-types.csv")
source_types <- as.character(obj$clust_annot)
stopifnot(
    !anyNA(source_types),
    !anyDuplicated(cell_types$source_label),
    !anyDuplicated(cell_types$figure_id),
    setequal(unique(source_types), cell_types$source_label)
)
cell_types <- cell_types[order(cell_types$figure_id), ]
figure_labels <- sprintf("%s (%d)", cell_types$figure_label, cell_types$figure_id)
obj$clust_annot <- factor(source_types, levels = cell_types$source_label, labels = figure_labels)

config <- ShinyCell2::createConfig(obj, meta.to.include = fields, legendCols = 1L)
config$UI <- unname(labels[config$ID])
config$default <- c(1L, 2L, 0L, 0L)[match(config$ID, fields)]
config$fCL[config$ID == "clust_annot"] <- paste(cell_types$color, collapse = "|")
config$fRow[config$ID == "seurat_clusters"] <-
    ceiling(config$fRow[config$ID == "seurat_clusters"] / 2)

dir.create(output, recursive = TRUE)
ShinyCell2::makeShinyFiles(
    obj, config, assay = "RNA", assay.slot = "data",
    dimred.to.use = "umap", default.dimred = "umap",
    shiny.prefix = "gonodendron", shiny.dir = output
)
ShinyCell2::makeShinyCodes(
    shiny.title = "Physalia utriculus · Gonodendron single-nucleus RNA-seq",
    shiny.prefix = "gonodendron", shiny.headers = "Gonodendron",
    shiny.dir = output
)

# The selectize input updates asynchronously when the Y-axis source changes.
server <- file.path(output, "server.R")
lines <- readLines(server, warn = FALSE)
violin <- which(trimws(lines) == "gonodendronb1oup <- reactive({")
stopifnot(length(violin) == 1L)
lines <- append(lines, c(
    "  req(input$gonodendronb1inp1, input$gonodendronb1inp2)",
    "  req(input$gonodendronb1inp2 %in% getGgonodendronb1inp1()[[1]])"
), after = violin)
writeLines(lines, server)

source("theme/apply.R")
initialize_umap_controls(output)
reuse_umap_legend(output)
apply_atlas_theme(output)
apply_expression_palette(output)
apply_comparison_notice(output)
apply_violin_axis_labels(output)
defer_secondary_plot_packages(output)
