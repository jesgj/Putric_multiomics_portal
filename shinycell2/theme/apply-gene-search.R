# Security audit: bound visitor-supplied pairwise comparisons in scVioBox.
# stat_compare_means runs one statistical test per surviving pair, the raw
# value has no size bound, and duplicate pairs are not deduplicated, so cap
# the value, the parsed lines, and the deduplicated pair count.
bound_vio_box_pairs <- function(functions) {
    lines <- readLines(functions, warn = FALSE)
    vio_if <- which(trimws(lines) == 'if(inpstp1 != "none"){')
    stopifnot(length(vio_if) == 1L)
    tokenize <- vio_if + 1L
    stopifnot(grepl("compList = strsplit(gsub(", lines[tokenize], fixed = TRUE))
    filtered <- which(trimws(lines) == "compList = compList[!sapply(compList, is.null)]")
    stopifnot(length(filtered) == 1L, filtered > tokenize, filtered - tokenize <= 6L)
    lines <- append(lines, c(
        '    if(length(inpstp2) != 1L || is.na(inpstp2)){inpstp2 = ""}',
        '    if(nchar(inpstp2) > 2000L){inpstp2 = substr(inpstp2, 1L, 2000L)}'
    ), after = vio_if)
    tokenize <- tokenize + 2L
    lines <- append(lines, '    compList = head(compList, 100L)', after = tokenize)
    filtered <- filtered + 3L
    lines <- append(lines, c(
        '    compList = unique(compList)',
        '    if(length(compList) > 25L){compList = head(compList, 25L)}'
    ), after = filtered)
    writeLines(lines, functions)
}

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
    bound_vio_box_pairs(functions)

    ui <- file.path(output, "ui.R")
    lines <- readLines(ui, warn = FALSE)
    lines <- sub("List of gene names <br />", "Gene names or IDs <br />", lines, fixed = TRUE)
    writeLines(lines, ui)
}
