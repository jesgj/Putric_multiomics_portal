export const studySamples = ["DGZ_1", "DGZ_2", "DZ_1", "DZ_2", "GD_1", "GD_2", "GZ_1", "GZ_2"];
export const atacConditions = ["DGZ", "DZ", "GD", "GZ"];
export const wgbsConditions = [...atacConditions, "PN"];
export const wgbsSamples = [...studySamples, "PN_1", "PN_2"];
export const bioStudiesAtacUrl = "https://ftp.ebi.ac.uk/pub/databases/biostudies/E-MTAB-/264/E-MTAB-17264/Files/";
const bioStudiesWgbsUrl = "https://ftp.ebi.ac.uk/pub/databases/biostudies/E-MTAB-/267/E-MTAB-17267/Files/";
export const wgbsWindowLimit = 1_000_000;
const environment = import.meta.env ?? {};
const withTrailingSlash = (url) => url.endsWith("/") ? url : `${url}/`;
export const wgbsBedGraphUrl = (sample) =>
  `${withTrailingSlash(environment.VITE_WGBS_BASE_URL || bioStudiesWgbsUrl)}WGBS_${sample}_CpG.bedGraph`;
export const wgbsIndexFiles = wgbsConditions.map((condition) => `wgbs-index/${condition}.json`);
export const studyLocus = "scaffold_1:250000-500000";
export const rnaStructures = ["DGZ", "GD", "GZ", "PN", "TE"];
export const rnaFiles = rnaStructures.flatMap((structure) =>
  [1, 2].flatMap((replicate) => ["fwd", "rev"].map((strand) => `RNAseq_${structure}_${replicate}.${strand}.bw`))
);
export const rnaWindowLimit = 5_000_000;
const zenodoFiles = "https://zenodo.org/api/records/25089258/files";
export const zenodoFastaUrl = `${zenodoFiles}/Physalia_utriculus.genome.v1.0.fasta/content`;
export const repeatIndexFile = "annotation-index/repeatmasker.json";
export const repeatWindowLimit = 1_000_000;
export const studyAnnotations = [
  { id: "promoters", title: "Promoter-proximal ATAC peaks", color: "#f6b6a8", file: "Physalia_utriculus.ATAC.promoter_proximal.bed" },
  { id: "distal", title: "Distal ATAC peaks", color: "#edce83", file: "Physalia_utriculus.ATAC.distal_elements.bed" },
  { id: "repeats", title: "RepeatMasker repeats", color: "#9ad0ba", file: "Physalia_utriculus.repeatmasker.kimura.bed" },
];

function studyAnnotationTrack(assetUrl, { id, title, color, file }) {
  const url = `${zenodoFiles}/${file}/content`;
  return {
    name: `annotation_${id}`,
    title,
    height: 15,
    data: { lazy: { type: "remoteBed", url, ...(id === "repeats" && { indexUrl: assetUrl(repeatIndexFile) }) } },
    mark: { type: "rect", color, minWidth: 1 },
    encoding: {
      ...locusEncoding("chromStart", "chromEnd"),
      y: { value: 0.2 },
      y2: { value: 0.8 },
      tooltip: [
        { field: "name", title: "Annotation" },
        ...(id === "repeats" ? [{ field: "kimura", title: "Kimura divergence", format: ".2f" }] : []),
        { field: "chrom", title: "Contig" },
        { field: "chromStart", title: "Start (0-based)", format: ",d" },
        { field: "chromEnd", title: "End", format: ",d" },
      ],
    },
  };
}

function rnaTracks(assetUrl, structure, replicates, colors) {
  return [["fwd", "forward", colors.fwd ?? "#eab978"], ["rev", "reverse", colors.rev ?? "#f0a8c0"]].flatMap(([strand, label, color]) => {
    const urls = [1, 2].map((replicate) =>
      assetUrl(`RNAseq_${structure}_${replicate}.${strand}.bw`)
    );
    return (replicates ? urls : [urls]).map((url, index) => ({
      name: `rna_${structure}_${strand}${replicates ? "_" + (index + 1) : ""}`,
      title: `RNA-seq ${structure} / ${label} / ${replicates ? "replicate " + (index + 1) : "mean"}`,
      height: 42,
      data: { lazy: { type: "rnaBigWig", url, mean: !replicates, debounce: 450 } },
      mark: { type: "rect", color },
      encoding: {
        ...locusEncoding("start", "end"),
        y: { field: "score", type: "quantitative", axis: { title: "CPM", tickCount: 2 } },
        y2: { value: 0 },
        tooltip: [{ field: "score", title: "RNA-seq coverage (CPM)", format: ".3g" }],
      },
    }));
  });
}

export function trackLabel(sample) {
  const [condition, replicate] = sample.split("_");
  const label = condition === "DZ" ? "TE" : condition;
  return { label, replicate };
}

function locusEncoding(start, end) {
  return {
    x: { chrom: "chrom", pos: start, type: "locus" },
    x2: { chrom: "chrom", pos: end },
  };
}

export function studyGenomeSpec(assetUrl, replicates, perTrackAtac = false, selectedRna = [], { atac = true, wgbs = true, meanAtacFromReplicates = false, colors = {}, selectedAnnotations = [] } = {}) {
  const atacTracks = replicates ? studySamples : atacConditions;
  const wgbsTracks = replicates ? wgbsSamples : wgbsConditions;
  const bedEncoding = locusEncoding("chromStart", "chromEnd");
  const tooltips = [
    { field: "name", title: "Name" },
    { field: "chrom", title: "Contig" },
    { field: "chromStart", title: "Start (0-based)" },
    { field: "chromEnd", title: "End" },
  ];
  const annotation = (name, color, size) => ({
    data: { lazy: { type: "bigbed", url: assetUrl(`${name}.bb`) } },
    mark: { type: "rect", color, minWidth: 1 },
    encoding: {
      ...bedEncoding,
      y: { value: 0.5 - size / 56 },
      y2: { value: 0.5 + size / 56 },
      tooltip: [...tooltips, { field: "strand" }],
    },
  });

  return {
    genomes: { dec23: { url: assetUrl("chrom.sizes") } },
    assembly: "dec23",
    spacing: 7,
    padding: { right: 24 },
    resolve: { scale: { x: "shared" }, axis: { x: "shared" } },
    scales: {
      x: {
        type: "locus",
        name: "locus",
        domain: [
          { chrom: "scaffold_1", pos: 249999 },
          { chrom: "scaffold_1", pos: 499999 },
        ],
        zoom: true,
      },
    },
    vconcat: [
      {
        name: "reference",
        title: "Physalia_utriculus.genome.v1.0.fasta",
        height: 18,
        data: { lazy: { type: "indexedFasta", url: assetUrl("reference.fa"), indexUrl: assetUrl("reference.fa.fai"), windowSize: 600 } },
        transform: [
          { type: "flattenSequence", as: ["offset", "base"] },
          { type: "formula", expr: "datum.start + datum.offset + 0.5", as: "position" },
        ],
        layer: [{
          // Fade out cached bases before the 11 px glyphs overlap on zoom-out.
          opacity: { unitsPerPixel: [1 / 8, 1 / 11], values: [0, 1] },
          mark: { type: "text", size: 11 },
          encoding: {
            x: { chrom: "chrom", pos: "position", type: "locus" },
            text: { field: "base" },
            color: {
              field: "base",
              type: "nominal",
              scale: { domain: ["A", "C", "G", "T", "N"], range: ["#a5f4de", "#82c7ed", "#ffd68c", "#ffa6b7", "#b3c5d5"] },
              legend: null,
            },
          },
        }],
      },
      {
        name: "gene-models",
        title: "Physalia_utriculus.annotation.v1.0.gff3",
        height: 28,
        data: { lazy: { type: "bigbed", url: assetUrl("genes.bb") } },
        layer: [
          {
            name: "gene-directions",
            transform: [
              { type: "filter", expr: "datum.strand === '+' || datum.strand === '-'" },
            ],
            mark: {
              type: "arrow",
              color: colors.genes ?? "#a8deee",
              size: 1.25,
              headShape: "open",
              headWidth: 6,
              headSpacing: 18,
              clip: true,
            },
            encoding: {
              ...bedEncoding,
              y: { value: 0.5 },
              direction: {
                field: "strand",
                type: "nominal",
                scale: { type: "ordinal", domain: ["+", "-"], range: ["forward", "reverse"] },
              },
              tooltip: [...tooltips, { field: "strand", title: "Strand" }],
            },
          },
          annotation("exons", colors.exons ?? "#d2e9f1", 14),
        ],
      },
      ...studyAnnotations.filter(({ id }) => selectedAnnotations.includes(id))
        .map((track) => studyAnnotationTrack(assetUrl, { ...track, color: colors[track.id] ?? track.color })),
      ...(atac ? [{
        name: "atac",
        spacing: 7,
        resolve: {
          scale: perTrackAtac ? { x: "shared" } : { x: "shared", y: "shared", fillOpacity: "shared" },
          axis: { x: "shared", y: "independent" },
        },
        ...(!perTrackAtac && {
          params: [{ name: "atacMaximum", value: 1 }],
          scales: {
            y: { name: "atacRpgc", domain: { expr: "[0, atacMaximum]" }, nice: true, clamp: true },
            // Measure the visible signal even when the displayed y-axis is fixed.
            fillOpacity: { name: "atacVisibleRpgc", domain: { source: "viewport" }, range: [0, 0], nice: false },
          },
        }),
        vconcat: atacTracks.flatMap((sample, index) => {
          const { label, replicate } = trackLabel(sample);
          const title = `ATAC ${label}`;
          const signal = !replicates && meanAtacFromReplicates
            ? { type: "meanBigWig", mean: true, url: [1, 2].map((rep) => assetUrl(`ATAC_${sample}_${rep}.bw`)) }
            : { type: "meanBigWig", mean: false, url: assetUrl(`ATAC_${sample}${replicates ? "" : "_mean"}.bw`) };
          return [
            {
              name: `signal_${sample}`,
              title: replicate ? `${title} / replicate ${replicate}` : title,
              height: 42,
              data: { lazy: signal },
              layer: [
                {
                  mark: { type: "rect", color: colors.atac ?? "#82c7ed" },
                  encoding: {
                    ...locusEncoding("start", "end"),
                    y: {
                      field: "score",
                      type: "quantitative",
                      axis: { title: index === Math.floor(atacTracks.length / 2) ? "RPGC" : null, tickCount: 2 },
                    },
                    y2: { value: 0 },
                    tooltip: [{ field: "score", title: "ATAC signal (RPGC)", format: ".3g" }],
                  },
                },
                ...(!perTrackAtac ? [{
                  mark: { type: "rect", tooltip: null },
                  encoding: {
                    ...locusEncoding("start", "end"),
                    y: { value: 0 },
                    y2: { value: 0 },
                    fillOpacity: { field: "score", type: "quantitative", legend: null },
                  },
                }] : []),
              ],
            },
            {
              name: `peaks_${sample}`,
              height: 12,
              data: { lazy: { type: "bigbed", url: assetUrl(`ATAC_${sample}${replicates ? "" : "_shared"}.bb`) } },
              mark: { type: "rect", color: colors.peaks ?? "#a5f4de", minWidth: 1 },
              encoding: {
                ...bedEncoding,
                tooltip: replicates ? [
                  ...tooltips,
                  { field: "originalScore", title: "Peak score" },
                  { field: "signalValue", title: "Signal value" },
                  { field: "pValue", title: "−log10 p-value" },
                  { field: "qValue", title: "−log10 q-value" },
                  { field: "peak", title: "Summit offset" },
                ] : tooltips,
              },
            },
          ];
        }),
      }] : []),
      ...(() => {
        const tracks = rnaStructures
          .filter((structure) => selectedRna.includes(structure))
          .flatMap((structure) => rnaTracks(assetUrl, structure, replicates, colors));
        if (!tracks.length) return [];
        return [{
          name: "rna",
          title: "RNA-seq coverage (shared CPM scale)",
          spacing: 7,
          // A shared y scale is required for valid comparisons across
          // structures and strands. x remains the shared locus scale.
          resolve: {
            scale: { x: "shared", y: "shared" },
            axis: { x: "shared", y: "shared" },
          },
          vconcat: tracks,
        }];
      })(),
      ...(wgbs ? wgbsTracks : []).map((sample, index) => {
        const { label, replicate } = trackLabel(sample);
        return {
          name: `wgbs_${sample}`,
          title: `WGBS ${label}${replicate ? " / replicate " + replicate : ""}`,
          height: 42,
          data: { lazy: {
            type: "wgbsBedGraph",
            url: assetUrl(`wgbs-index/${sample.split("_")[0]}.json`),
            ...(replicates && { sample }),
          } },
          mark: { type: "rect", color: colors.wgbs ?? "#c5b4ff", minWidth: 1 },
          encoding: {
            ...locusEncoding("start", "end"),
            y: {
              field: "score",
              type: "quantitative",
              scale: { domain: [0, 1], nice: false },
              axis: {
                title: index === Math.floor(wgbsTracks.length / 2) ? "CpG methylation" : null,
                values: [0, 0.5, 1],
              },
            },
            y2: { value: 0 },
            tooltip: [
              { field: "score", title: "CpG methylation (0–1)", format: ".3f" },
              { field: "cpgCount", title: "Measured CpGs", format: ",d" },
            ],
          },
        };
      }),
    ],
  };
}
