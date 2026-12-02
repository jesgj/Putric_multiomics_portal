initialize_umap_controls <- function(output) {
    ui <- file.path(output, "ui.R")
    server <- file.path(output, "server.R")
    ui_lines <- readLines(ui, warn = FALSE)
    server_lines <- readLines(server, warn = FALSE)
    feature <- grep('selectInput("gonodendrona1inp1",', ui_lines, fixed = TRUE)
    observer <- grep('^observeEvent.*input\\$gonodendrona1ass1', server_lines)
    stopifnot(length(feature) == 1L, length(observer) == 1L,
              grepl("choices = NULL", ui_lines[feature], fixed = TRUE),
              trimws(server_lines[observer + 5L]) == "})")

    # Send the default metadata choices with the page so the first plot can
    # start before a server-side selectize update reaches the browser.
    ui_lines[feature] <- sub(
        "choices = NULL",
        "choices = gonodendronconf$UI, selected = gonodendrondef$meta1",
        ui_lines[feature], fixed = TRUE
    )
    server_lines[observer + 5L] <- "}, ignoreInit = TRUE)"
    writeLines(ui_lines, ui)
    writeLines(server_lines, server)
}

reuse_umap_legend <- function(output) {
    server <- file.path(output, "server.R")
    lines <- readLines(server, warn = FALSE)
    render <- which(startsWith(lines, "output$gonodendrona1oup3 <- renderPlot("))
    height <- which(grepl("grobHeight(g_legend(gonodendrona1oup1()))", lines, fixed = TRUE))
    stopifnot(length(render) == 1L, length(height) == 1L,
              grepl("g_legend(gonodendrona1oup1())", lines[render], fixed = TRUE))
    lines[c(render, height)] <- sub(
        "g_legend(gonodendrona1oup1())", "gonodendron_umap_legend()",
        lines[c(render, height)], fixed = TRUE
    )
    lines <- append(lines, "gonodendron_umap_legend <- reactive(g_legend(gonodendrona1oup1()))",
                    after = render - 1L)
    writeLines(lines, server)
}

apply_atlas_theme <- function(output) {
    ui <- file.path(output, "ui.R")
    lines <- readLines(ui, warn = FALSE)
    title <- grep("^  titlePanel\\(", lines)
    if (length(title) != 1L) {
        stop("Expected one titlePanel in the generated ShinyCell2 UI.")
    }

    www <- file.path(output, "www")
    dir.create(www, showWarnings = FALSE)
    stopifnot(
        file.copy("theme/atlas.css", www, overwrite = TRUE),
        file.copy("theme/header.R", file.path(output, "atlas-header.R"), overwrite = TRUE)
    )
    lines[title] <- paste0(
        '  tags$head(tags$link(rel = "stylesheet", href = "atlas.css")),\n',
        '  source("atlas-header.R", local = TRUE)$value,'
    )
    # Give the taller categorical legends enough room in downloaded plots.
    legend_height <- grep('numericInput\\("gonodendrona[12]oup[34]\\.h", "Legend height:', lines) + 1L
    stopifnot(length(legend_height) == 3L, all(grepl("value = 2", lines[legend_height], fixed = TRUE)))
    lines[legend_height] <- sub("value = 2", "value = 5", lines[legend_height], fixed = TRUE)
    writeLines(lines, ui)
}

apply_expression_palette <- function(output) {
    ui <- file.path(output, "ui.R")
    server <- file.path(output, "server.R")
    ui_lines <- readLines(ui, warn = FALSE)
    server_lines <- readLines(server, warn = FALSE)
    control <- grep('radioButtons\\("gonodendrona2col2",', ui_lines)
    palette <- grep("^names\\(cList\\) =", server_lines)
    stopifnot(
        length(control) == 1L,
        grepl("choices = c(", ui_lines[control + 1L], fixed = TRUE),
        grepl('selected = "White-Red"', ui_lines[control + 2L], fixed = TRUE),
        length(palette) == 1L
    )
    ui_lines[control + 1L] <- sub(
        "choices = c(", 'choices = c("Figure palette", ',
        ui_lines[control + 1L], fixed = TRUE
    )
    ui_lines[control + 2L] <- sub(
        '"White-Red"', '"Figure palette"', ui_lines[control + 2L], fixed = TRUE
    )
    server_lines <- append(server_lines, c(
        'cList[["Figure palette"]] <- c(',
        '  "#FBFAE4", "#F8F1B4", "#C8E3AB", "#89C2AC", "#50AAB6",',
        '  "#2F7CB0", "#274C92", "#252D71", "#141222"',
        ')'
    ), after = palette)
    writeLines(ui_lines, ui)
    writeLines(server_lines, server)
}

apply_comparison_notice <- function(output) {
    ui <- file.path(output, "ui.R")
    server <- file.path(output, "server.R")
    ui_lines <- readLines(ui, warn = FALSE)
    server_lines <- readLines(server, warn = FALSE)
    controls <- grep('fluidRow(column(3, downloadButton("gonodendrona2oup5.dl"', ui_lines, fixed = TRUE)
    render <- grep("^output\\$gonodendrona2oup5\\.ui <- renderUI", server_lines)
    stopifnot(length(controls) == 1L, length(render) == 1L)
    controls_end <- grep('numericInput("gonodendrona2oup5.w"', ui_lines, fixed = TRUE) + 1L
    stopifnot(length(controls_end) == 1L, controls_end > controls)
    server_lines[render] <- paste(c(
        'output$gonodendrona2oup5.ui <- renderUI({',
        '  req(input$gonodendrona2inp1, input$gonodendrona2inp2,',
        '      input$gonodendrona2ass1, input$gonodendrona2ass2)',
        '  groups <- gonodendronconf[!is.na(fCL)]$UI',
        '  left_group <- input$gonodendrona2ass1 == "Cell Information" && input$gonodendrona2inp1 %in% groups',
        '  right_group <- input$gonodendrona2ass2 == "Cell Information" && input$gonodendrona2inp2 %in% groups',
        '  if (xor(left_group, right_group)) {',
        '    return(tags$p("To compare expression across cell types, use Violinplot / Boxplot. The table shows how many nuclei express the selected gene."))',
        '  }',
        '  tagList(plotOutput("gonodendrona2oup5", height = pList[input$gonodendrona2psz]),',
        ui_lines[controls:controls_end],
        '  )',
        '})'
    ), collapse = "\n")
    ui_lines[controls - 1L] <- sub(", *$", "", ui_lines[controls - 1L])
    writeLines(ui_lines[-(controls:controls_end)], ui)
    writeLines(server_lines, server)
}

apply_violin_axis_labels <- function(output) {
    plot_code <- file.path(output, "shinyFunc.R")
    lines <- readLines(plot_code, warn = FALSE)
    axis <- which(trimws(lines) == "ggOut = ggOut + xlab(inp1) + ylab(inp2) +")
    stopifnot(length(axis) == 1L, grepl("sctheme(", lines[axis + 1L], fixed = TRUE))
    lines[axis + 1L] <- paste(c(
        "    scale_x_discrete(labels = function(labels) {",
        '      vapply(labels, function(label) paste(strwrap(label, width = 23), collapse = "\\n"), character(1))',
        "    }) +",
        "    sctheme(base_size = inpfsz, Xang = 76, XjusH = 1) +",
        "    theme(axis.text.x = element_text(size = inpfsz * 0.7),",
        "          plot.margin = margin(8, 12, 12, 24)) +"
    ), collapse = "\n")
    writeLines(lines, plot_code)
}


defer_secondary_plot_packages <- function(output) {
    packages <- c(
        H5File = "hdf5r",
        dendro_data = "ggdendro",
        stat_compare_means = "ggpubr",
        grid.arrange = "gridExtra",
        arrangeGrob = "gridExtra"
    )
    for (name in c("server.R", "shinyFunc.R")) {
        path <- file.path(output, name)
        lines <- readLines(path, warn = FALSE)
        imports <- paste0("library(", unique(packages), ")")
        lines <- lines[!trimws(lines) %in% imports]
        for (symbol in names(packages)) {
            pattern <- paste0("(?<![[:alnum:]_.:])", gsub(".", "[.]", symbol, fixed = TRUE),
                              "(?=\\(|\\$)")
            lines <- gsub(pattern, paste0(packages[[symbol]], "::", symbol), lines, perl = TRUE)
        }
        writeLines(lines, path)
    }
}
