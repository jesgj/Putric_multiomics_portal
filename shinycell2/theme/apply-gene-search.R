apply_gene_search <- function(output, features) {
    gene_index <- readRDS(file.path(output, "gonodendrongene.rds"))$RNA
    ids <- names(gene_index)
    stopifnot(length(ids) > 0L, all(ids %in% rownames(features)),
              all(c("gene_id", "gene_name", "feature_label") %in% names(features)))
    annotations <- features[ids, c("gene_id", "gene_name", "feature_label")]
    stopifnot(identical(as.character(annotations$gene_id), ids),
              !anyNA(annotations$feature_label), !anyDuplicated(annotations$feature_label))
    saveRDS(annotations, file.path(output, "gene-annotations.rds"))
    stopifnot(file.copy("theme/gene-search.R", output))

    server <- file.path(output, "server.R")
    lines <- readLines(server, warn = FALSE)
    source_line <- which(trimws(lines) == 'source("./shinyFunc.R")')
    stopifnot(length(source_line) == 1L)
    lines <- append(lines, 'source("gene-search.R")', after = source_line - 1L)

    # Keep the selected values as feature IDs for ShinyCell2's HDF5 lookups.
    choices <- which(startsWith(trimws(lines), "res <- names(gonodendrongene[["))
    stopifnot(length(choices) == 5L)
    lines[choices] <- sub("res <- names(", "res <- gene_choices(names(", lines[choices], fixed = TRUE)
    lines[choices] <- paste0(trimws(lines[choices], which = "right"), ")")

    selectors <- grep('updateSelectizeInput[(]session, "gonodendron(a[123]inp[12]|b1inp2)"', lines)
    stopifnot(length(selectors) == 6L)
    for (selector in selectors) {
        options <- selector + 2L
        stopifnot(grepl("create = TRUE", lines[options], fixed = TRUE))
        if (!grepl("render = I(optCrt)", lines[options], fixed = TRUE)) {
            stopifnot(grepl("render = I(optCrt)", lines[options + 1L], fixed = TRUE))
            lines[options + 1L] <- ""
        }
        lines[options] <- sub("create = TRUE,.*",
                              'placeholder = "Search by gene name or ID"))', lines[options])
    }

    status <- which(startsWith(lines, "output$gonodendronb3oupTxt <- renderUI("))
    plot <- which(startsWith(lines, "gonodendronb3oup <- reactive("))
    stopifnot(length(status) == 1L, length(plot) == 1L, trimws(lines[plot - 2L]) == "})")
    status_code <- c(
        'output$gonodendronb3oupTxt <- renderUI({',
        '  req(input$gonodendronb3inp, input$gonodendronb3ass1)',
        '  gene_list_status(scGeneList(input$gonodendronb3inp, gonodendrongene[[input$gonodendronb3ass1]]))',
        '})'
    )
    lines <- c(head(lines, status - 1L), status_code, tail(lines, -(plot - 2L)))
    writeLines(lines, server)

    functions <- file.path(output, "shinyFunc.R")
    lines <- readLines(functions, warn = FALSE)
    start <- which(startsWith(lines, "scGeneList <- function("))
    stopifnot(length(start) == 1L, trimws(lines[start + 5L]) == "}")
    lines <- c(head(lines, start - 1L), 'scGeneList <- resolve_gene_list', tail(lines, -(start + 5L)))
    writeLines(lines, functions)

    ui <- file.path(output, "ui.R")
    lines <- readLines(ui, warn = FALSE)
    lines <- sub("List of gene names <br />", "Gene names or IDs <br />", lines, fixed = TRUE)
    writeLines(lines, ui)
}
