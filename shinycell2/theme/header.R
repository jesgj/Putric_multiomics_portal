atlas_url <- Sys.getenv("ATLAS_PORTAL_URL", unset = "https://jesgj.github.io/Putric_multiomics_portal/")
tags$header(
    class = "atlas-header",
    if (nzchar(atlas_url)) tags$a(class = "atlas-back", href = atlas_url, "← Back to the atlas"),
    tags$h1("Single-nucleus RNA-seq"),
    tags$p(tags$em("Physalia utriculus"), " · Gonodendron"),
    tags$p(class = "atlas-intro", "Explore cell types, clusters and RNA expression in gonodendron nuclei.")
)
