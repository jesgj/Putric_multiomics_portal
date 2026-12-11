import { embed } from "@genome-spy/core";
import "./portal.css";
import "./genome-browser.css";
import {
  bioStudiesAtacUrl, repeatWindowLimit, rnaStructures, rnaWindowLimit, studyAnnotations, studyGenomeSpec, studyLocus,
  trackLabel, wgbsBedGraphUrl, wgbsSamples, wgbsWindowLimit, zenodoFastaUrl,
} from "./study-genome.js";
import "./mean-bigwig.js";
import "./wgbs-bedgraph.js";
import "./remote-bed.js";
import {
  contigForDomain,
  formatDomain,
  loadChromSizes,
  locusForFeature,
  parseLocus,
  zoomToLocus,
} from "./genome-navigation.js";
import {
  createFeatureSearch,
  loadFeatureIndex,
} from "./feature-search.js";

const baseUrl = import.meta.env.BASE_URL ?? "/";

/** @param {string} path */
function assetUrl(path) {
  return new URL(`${baseUrl}${path}`, document.baseURI).href;
}

/** @param {string} selector */
function must(selector) {
  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return element;
}

const elements = {
  container: must("#genome-view"),
  status: must("#genome-status"),
  announcement: must("#genome-announcement"),
  locusForm: must("#locus-form"),
  locusInput: must("#locus-input"),
  navigationMessage: must("#navigation-message"),
  chromosomeSelect: must("#chromosome-select"),
  wholeGenomeButton: must("#whole-genome"),
  featureInput: must("#feature-query"),
  featureResults: must("#feature-results"),
  featureHint: must("#feature-hint"),
};

/** @param {string} text @param {"info" | "ok" | "error"} [tone] */
function setStatus(text, tone = "info") {
  if (elements.status.textContent !== text) elements.status.textContent = text;
  elements.status.dataset.tone = tone;
  if (tone !== "info" && elements.announcement.textContent !== text) {
    elements.announcement.textContent = text;
  }
}

/** @param {string} [text] */
function showNavigationMessage(text = "", invalidLocus = false) {
  if (invalidLocus) elements.locusInput.setAttribute("aria-invalid", "true");
  else elements.locusInput.removeAttribute("aria-invalid");
  elements.navigationMessage.textContent = text;
  elements.navigationMessage.hidden = !text;
}

/** @param {{order: string[], sizes: Map<string, number>}} chromSizes */
function fillChromosomeSelect(chromSizes) {
  elements.chromosomeSelect.replaceChildren();
  elements.chromosomeSelect.append(new Option("Whole genome", "*"));
  const multipleContigs = new Option("Multiple contigs", "");
  multipleContigs.disabled = true;
  elements.chromosomeSelect.append(multipleContigs);
  for (const contig of chromSizes.order) {
    const size = chromSizes.sizes.get(contig);
    elements.chromosomeSelect.append(
      new Option(`${contig} (${size.toLocaleString("en")} bp)`, contig),
    );
  }
}

function bindAtacScale(api) {
  const visible = api.getScaleResolutionByName("atacVisibleRpgc");
  const displayed = api.getScaleResolutionByName("atacRpgc");
  const maximum = api.getParam("atacMaximum");
  const range = must("#atac-range");
  const toggle = must("#atac-scale-toggle");
  const warning = must("#atac-scale-warning");
  const format = new Intl.NumberFormat("en", { maximumSignificantDigits: 4 });
  let fixed = false;

  function updateLabel() {
    const upper = displayed.getDomain()[1];
    range.textContent = `ATAC · 0–${format.format(upper)} RPGC · ${fixed ? "Fixed" : "Auto"}`;
    const clipped = fixed && visible.getDomain()[1] > upper;
    warning.textContent = clipped ? "Signal above the fixed limit is clipped." : "";
    warning.hidden = !clipped;
  }

  function updateMaximum() {
    const upper = visible.getDomain()[1];
    const next = Number.isFinite(upper) && upper > 0 ? upper : 1;
    if (!fixed && maximum.getValue() !== next) {
      maximum.setValue(next);
    }
    updateLabel();
  }

  visible.addEventListener("domain", updateMaximum);
  displayed.addEventListener("domain", updateLabel);
  toggle.addEventListener("click", () => {
    fixed = !fixed;
    toggle.textContent = fixed ? "Use auto scale" : "Fix scale";
    updateMaximum();
  });
  updateMaximum();
}

async function main() {
  const query = new URLSearchParams(location.search);
  const study = (import.meta.env.DEV || import.meta.env.MODE === "study") && !query.has("demo");
  const atac = study && (!import.meta.env.DEV || __LOCAL_GENOME_ASSETS__.atac);
  const wgbs = study;
  const replicates = query.has("replicates");
  const perTrackAtac = query.get("atacScale") === "per-track";
  const requestedRna = query.has("rna") ? query.getAll("rna") : rnaStructures;
  const selectedRna = rnaStructures.filter((structure) => requestedRna.includes(structure));
  const requestedAnnotations = query.getAll("annotation");
  const selectedAnnotations = studyAnnotations.filter(({ id }) =>
    requestedAnnotations.includes(id) && (id !== "repeats" || __LOCAL_GENOME_ASSETS__.repeatIndex),
  ).map(({ id }) => id);
  const directory = study ? (import.meta.env.DEV ? "__local/genome" : "genome") : "demo/genome";
  const hostedAtac = study && !import.meta.env.DEV;
  const customAtacUrl = import.meta.env.VITE_ATAC_BASE_URL;
  const atacUrl = customAtacUrl || bioStudiesAtacUrl;
  const trackUrl = (file) => {
    if (study && file === "reference.fa" && (!import.meta.env.DEV || !__LOCAL_GENOME_ASSETS__.fasta)) {
      return import.meta.env.VITE_REFERENCE_FASTA_URL || zenodoFastaUrl;
    }
    if (hostedAtac && file.startsWith("ATAC_") && file.endsWith(".bw")) {
      return new URL(file, atacUrl.replace(/\/?$/, "/")).href;
    }
    return assetUrl(`${directory}/${file}`);
  };
  if (wgbs) {
    const select = must("#wgbs-download-file");
    const download = must("#wgbs-download-link");
    for (const sample of wgbsSamples) {
      const { label, replicate } = trackLabel(sample);
      select.add(new Option(`${label} · replicate ${replicate}`, sample));
    }
    function updateDownload() {
      download.href = wgbsBedGraphUrl(select.value);
    }
    select.addEventListener("change", updateDownload);
    updateDownload();
    must("#wgbs-download").hidden = false;
  }
  const spec = study ? studyGenomeSpec(trackUrl, replicates, perTrackAtac, selectedRna, {
    atac, wgbs, selectedAnnotations, meanAtacFromReplicates: hostedAtac && !customAtacUrl,
  }) : trackUrl("spec.json");
  const example = study ? "mikado.scaffold_1G17 or SPG7" : "GENE_A or peak_1";
  const label = study ? "Physalia utriculus · Dec23" : "Synthetic demo";
  document.title = `${label} · Genome browser`;
  must("#assembly-label").textContent = label;
  must("#study-description").textContent = study
    ? ["Dec23 reference and gene models", "strand-specific RNA-seq", ...(atac ? ["ATAC-seq"] : []), ...(wgbs ? ["WGBS"] : [])].join(" · ")
    : "Synthetic gene models, ATAC peaks, and WGBS signal.";
  const atacScaleDescription = perTrackAtac ? "an independent RPGC scale for each track" : "a shared RPGC scale";
  must("#track-key").textContent = study ? [
    atac && `Blue shows ${replicates ? "" : "mean "}ATAC signal on ${atacScaleDescription}, and mint shows ${replicates ? "called" : "shared"} peaks.`,
    `Gold and pink show ${replicates ? "" : "mean "}forward and reverse RNA-seq coverage (CPM).`,
    wgbs && (replicates ? "Lavender shows CpG methylation (0–1)." : "Lavender shows mean methylation at CpGs measured in both replicates (0–1)."),
  ].filter(Boolean).join(" ") : "The demo shows synthetic gene models, called peaks, and DNA methylation signal.";
  must("#gene-start-key").hidden = !study;
  elements.locusInput.placeholder = study ? studyLocus : "chr1:1-500";
  elements.featureInput.placeholder = study ? "SPG7" : "GENE_A";
  if (study) must('label[for="feature-query"]').textContent = "Gene ID or name";

  const conditionLink = must("#condition-tracks");
  const replicateLink = must("#replicate-tracks");
  const atacScaleLink = must("#atac-scale-mode");
  const rnaForm = must("#rna-track-form");
  const rnaOptions = must("#rna-structures");
  const annotationOptions = must("#optional-annotations");
  const rnaZoomHint = must("#rna-zoom-hint");
  const repeatZoomHint = must("#repeat-zoom-hint");
  const wgbsZoomHint = must("#wgbs-zoom-hint");
  if (study) {
    must("#track-mode").hidden = false;
    (replicates ? replicateLink : conditionLink).setAttribute("aria-current", "page");
    for (const structure of rnaStructures) {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = "rna";
      checkbox.value = structure;
      checkbox.checked = selectedRna.includes(structure);
      checkbox.disabled = true;
      const label = document.createElement("label");
      label.append(checkbox, structure);
      rnaOptions.append(label);
    }
    for (const { id, title } of studyAnnotations) {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = "annotation";
      checkbox.value = id;
      checkbox.checked = selectedAnnotations.includes(id);
      checkbox.disabled = true;
      const available = id !== "repeats" || __LOCAL_GENOME_ASSETS__.repeatIndex;
      if (!available) checkbox.dataset.unavailable = "";
      const label = document.createElement("label");
      label.append(checkbox, available ? title : `${title} (index unavailable)`);
      annotationOptions.append(label);
    }
    rnaForm.hidden = false;
  }

  setStatus("Loading genome tracks…");

  const [api, chromSizes, features] = await Promise.all([
    embed(elements.container, spec, {
      wheelBehavior: "cooperative",
      onError(error) {
        console.error(error);
        setStatus("GenomeSpy reported an error.", "error");
        showNavigationMessage(error?.message ?? String(error));
        return true;
      },
    }),
    loadChromSizes(trackUrl("chrom.sizes")),
    loadFeatureIndex(trackUrl(study ? "features.json" : "search/features.json")),
  ]);

  const scale = api.getScaleResolutionByName("locus");
  if (!scale) {
    throw new Error('The specification is missing the named "locus" scale.');
  }
  if (atac) {
    if (perTrackAtac) {
      must("#atac-range").textContent = "ATAC · Per-track RPGC scale (GenomeSpy default)";
      must("#atac-scale-toggle").hidden = true;
      atacScaleLink.textContent = "Use shared scale";
    } else {
      bindAtacScale(api);
    }
    must("#atac-scale").hidden = false;
  }

  fillChromosomeSelect(chromSizes);
  const genomeLength = chromSizes.order.reduce((sum, chrom) => sum + chromSizes.sizes.get(chrom), 0);
  const navigation = must("#genome-navigation");

  async function moveViewport(width, shift = 0) {
    const [start, end] = scale.getDomain();
    const span = Math.min(genomeLength, Math.max(1, Math.round(width)));
    const midpoint = (start + end) / 2 + shift;
    const left = Math.max(0, Math.min(genomeLength - span, Math.round(midpoint - span / 2)));
    try {
      showNavigationMessage();
      await scale.zoomTo([left, left + span - 1], { duration: 220 });
      syncFromScale(true);
    } catch (error) {
      showNavigationMessage(error?.message ?? String(error));
    }
  }

  for (const button of navigation.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      const [start, end] = scale.getDomain();
      const span = end - start;
      const { zoom = 1, pan = 0 } = button.dataset;
      void moveViewport(span * Number(zoom), span * Number(pan) / 2);
    });
  }
  must("#zoom-to-rna").addEventListener("click", () => {
    void moveViewport(rnaWindowLimit);
  });

  let syncScheduled = false;
  function syncFromScale(updateFocusedInput = false) {
    const domain = scale.getComplexDomain();
    if (!Array.isArray(domain)) {
      return;
    }

    const contig = contigForDomain(domain, chromSizes);
    const [start, end] = scale.getDomain();
    rnaZoomHint.hidden = !study || !selectedRna.length || end - start <= rnaWindowLimit;
    repeatZoomHint.hidden = !selectedAnnotations.includes("repeats") || end - start <= repeatWindowLimit;
    wgbsZoomHint.hidden = !wgbs || end - start <= wgbsWindowLimit;
    elements.chromosomeSelect.value = contig;

    const locus = contig === "*" ? "*" : formatDomain(domain, chromSizes);
    if (updateFocusedInput || document.activeElement !== elements.locusInput) {
      elements.locusInput.value = locus;
    }
    if (study) {
      const tracks = new URLSearchParams({ locus });
      if (perTrackAtac) tracks.set("atacScale", "per-track");
      for (const structure of selectedRna) tracks.append("rna", structure);
      if (!selectedRna.length) tracks.set("rna", "");
      for (const id of selectedAnnotations) tracks.append("annotation", id);
      conditionLink.search = tracks.toString();
      tracks.set("replicates", "");
      replicateLink.search = tracks.toString();

      const scaleMode = new URLSearchParams(query);
      scaleMode.set("locus", locus);
      if (perTrackAtac) scaleMode.delete("atacScale");
      else scaleMode.set("atacScale", "per-track");
      atacScaleLink.href = `?${scaleMode}`;
    }
  }

  function scheduleSync() {
    if (syncScheduled) {
      return;
    }
    syncScheduled = true;
    requestAnimationFrame(() => {
      syncScheduled = false;
      syncFromScale();
    });
  }

  /**
   * @param {ReturnType<typeof parseLocus>} target
   */
  async function navigate(target) {
    showNavigationMessage();
    await zoomToLocus(scale, target, chromSizes);
    syncFromScale(true);
  }

  elements.locusInput.addEventListener("input", () => {
    if (elements.locusInput.hasAttribute("aria-invalid")) showNavigationMessage();
  });

  elements.locusForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const target = parseLocus(elements.locusInput.value, chromSizes);
      await navigate(target);
    } catch (error) {
      showNavigationMessage(error?.message ?? String(error), true);
      elements.locusInput.focus();
    }
  });

  elements.chromosomeSelect.addEventListener("change", async () => {
    try {
      const target = parseLocus(elements.chromosomeSelect.value, chromSizes);
      await navigate(target);
    } catch (error) {
      showNavigationMessage(error?.message ?? String(error));
    }
  });

  elements.wholeGenomeButton.addEventListener("click", async () => {
    try {
      await navigate(parseLocus("*", chromSizes));
    } catch (error) {
      showNavigationMessage(error?.message ?? String(error));
    }
  });

  createFeatureSearch({
    features,
    input: elements.featureInput,
    results: elements.featureResults,
    hint: elements.featureHint,
    announcement: must("#feature-announcement"),
    defaultHint: `Try ${example}.`,
    onSelect: async (feature) => {
      try {
        await navigate(locusForFeature(feature, chromSizes));
        elements.container.focus();
      } catch (error) {
        showNavigationMessage(error?.message ?? String(error));
      }
    },
  });

  if (study && query.has("locus")) {
    try {
      await zoomToLocus(scale, parseLocus(query.get("locus"), chromSizes), chromSizes, { duration: 0 });
    } catch (error) {
      showNavigationMessage(error?.message ?? String(error));
    }
  }

  scale.addEventListener("domain", scheduleSync);
  syncFromScale();

  rnaForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const formData = new FormData(rnaForm);
    const selection = formData.getAll("rna");
    const annotations = formData.getAll("annotation");
    if (selection.join() === selectedRna.join() && annotations.join() === selectedAnnotations.join()) {
      return;
    }
    const next = new URLSearchParams((replicates ? replicateLink : conditionLink).search);
    next.delete("rna");
    for (const structure of selection) next.append("rna", structure);
    if (!selection.length) next.set("rna", "");
    next.delete("annotation");
    for (const id of annotations) next.append("annotation", id);
    location.search = next.toString();
  });

  const readyMessage = `${chromSizes.order.length.toLocaleString("en")} contigs, ${features.length.toLocaleString("en")} searchable features.`;
  function updateTrackStatus() {
    const sources = api.dataLoading.getSnapshot();
    const loading = sources.filter(({ status }) => status === "loading");
    const loadingAnnotations = studyAnnotations.filter(({ id }) =>
      loading.some(({ viewPath }) => viewPath.split("/").at(-1) === `annotation_${id}`),
    );
    if (loadingAnnotations.length) {
      setStatus(`Loading from Zenodo · ${loadingAnnotations.map(({ title }) => title).join(", ")}…`);
    } else if (sources.some(({ status }) => status === "error")) {
      setStatus("Some tracks could not load. Reload the page to try again.", "error");
    } else if (loading.length) {
      setStatus("Loading visible tracks…");
    } else {
      setStatus(`Ready. ${readyMessage}`, "ok");
    }
  }

  api.dataLoading.subscribe(updateTrackStatus);
  updateTrackStatus();

  // Exposed for local verification and lightweight integration checks.
  window.__genomeBrowser = {
    api,
    scale,
    chromSizes,
    features,
  };
  document.querySelectorAll(".browser-toolbar :disabled, #feature-query:disabled, #rna-track-form :disabled:not([data-unavailable])")
    .forEach((control) => { control.disabled = false; });
  must(".annotation-jump").hidden = false;
  must("#genome-zoom-help").hidden = false;
  navigation.hidden = false;
  document.documentElement.dataset.genomeBrowser = "ready";

  window.addEventListener(
    "pagehide",
    (event) => {
      if (event.persisted) return;
      try {
        api.finalize();
      } catch (error) {
        console.error(error);
      }
    },
  );
}

void main().catch((error) => {
  console.error(error);
  setStatus("The genome browser could not start.", "error");
  showNavigationMessage(error?.message ?? String(error));
});
