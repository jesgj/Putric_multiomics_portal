gene_annotations <- readRDS("gene-annotations.rds")
gene_labels <- setNames(as.character(gene_annotations$feature_label), gene_annotations$gene_id)
gene_names <- trimws(tolower(gene_annotations$gene_name))
gene_ids_by_name <- split(gene_annotations$gene_id, gene_names)

gene_choices <- function(ids) {
    setNames(ids, gene_labels[ids])
}

resolve_gene_list <- function(input, gene_index) {
    ids <- names(gene_index)
    # Bound the work before any parsing: the value is client-controlled and
    # may be arbitrarily large, while the 50-gene policy is only enforced
    # after resolution. A policy-compliant list fits well within both caps.
    input <- if (is.null(input)) "" else as.character(input)[[1L]]
    if (is.na(input)) input <- ""
    input <- substr(input, 1L, 2000L)
    tokens <- unique(trimws(unlist(strsplit(input, "[,;\n]"))))
    tokens <- head(tokens[nzchar(tokens)], 500L)
    resolved <- tokens
    names_only <- !tokens %in% ids
    hits <- gene_ids_by_name[tolower(tokens[names_only])]
    resolved[names_only] <- vapply(hits, function(matches) {
        if (length(matches) == 1L) matches else NA_character_
    }, character(1))
    ambiguous <- logical(length(tokens))
    ambiguous[names_only] <- lengths(hits) > 1L
    present <- resolved %in% ids
    keep <- !present | !duplicated(resolved)
    data.table::data.table(query = tokens, gene = resolved, present = present,
                           ambiguous = ambiguous)[keep]
}

gene_list_status <- function(genes) {
    if (nrow(genes) > 50L) {
        return("Enter up to 50 genes.")
    }
    missing <- genes$query[!genes$present & !genes$ambiguous]
    ambiguous <- genes$query[genes$ambiguous]
    shiny::tagList(
        sprintf("%d genes found", sum(genes$present)),
        if (length(missing)) shiny::tags$div("Genes not found:", paste(missing, collapse = ", ")),
        if (length(ambiguous)) shiny::tags$div(
            "Use IDs for names that match multiple genes:", paste(ambiguous, collapse = ", ")
        )
    )
}
