import { embed } from "@genome-spy/core";
import "./portal.css";
import "./genome-browser.css";
import {
  bioStudiesAtacUrl, repeatWindowLimit, rnaStructures, rnaWindowLimit, studyAnnotations, studyGenomeSpec, studyLocus,
  wgbsWindowLimit, zenodoFastaUrl,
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
const localAssets = typeof __LOCAL_GENOME_ASSETS__ === "object" && __LOCAL_GENOME_ASSETS__
  ? __LOCAL_GENOME_ASSETS__
  : {};

/** @param {string} path */
function assetUrl(path) {
  return new URL(`${baseUrl}${path}`, document.baseURI).href;
}

/** @param {string} url */
function withTrailingSlash(url) {
  return url.endsWith("/") ? url : `${url}/`;
}

/**
 * Map an RNA BigWig filename to the configured streaming base. A Zenodo-style
 * file API needs the extra "/content" suffix; a plain mirror directory does not.
 *
 * @param {string} baseUrl
 * @param {string} file
 */
function remoteRnaUrl(baseUrl, file) {
  const base = withTrailingSlash(baseUrl);
  return /\/files\/$/.test(base) ? `${base}${file}/content` : `${base}${file}`;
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
  contigFilter: must("#contig-filter"),
  contigFilterHint: must("#contig-filter-hint"),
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

let activeChromSizes;
let currentContig = "*";
let renderedContigs = new Set(["*", ""]);
let contigFilterText = "";

/**
 * Rebuild the contig select, optionally limited by the filter input. The
 * disabled "Multiple contigs" option represents a view that spans contigs and
 * remains present in every rendering, including filtered ones.
 *
 * @param {string} selected
 */
function renderContigOptions(selected = currentContig) {
  currentContig = selected;
  const needle = contigFilterText.trim().toLowerCase();
  const matches = needle
    ? activeChromSizes.order.filter((contig) => contig.toLowerCase().includes(needle))
    : activeChromSizes.order;
  const options = [new Option("Whole genome", "*")];
  const multipleContigs = new Option("Multiple contigs", "");
  multipleContigs.disabled = true;
  multipleContigs.selected = selected === "";
  multipleContigs.title = "The current view spans more than one contig";
  options.push(multipleContigs);

  // Keep the current contig visible even when it does not match the filter.
  const extra = selected && selected !== "*" && !matches.includes(selected) ? [selected] : [];
  for (const contig of [...extra, ...matches]) {
    const size = activeChromSizes.sizes.get(contig);
    options.push(new Option(`${contig} (${size.toLocaleString("en")} bp)`, contig));
  }

  elements.chromosomeSelect.replaceChildren(...options);
  elements.chromosomeSelect.value = selected;
  renderedContigs = new Set(["*", "", ...extra, ...matches]);

  const total = activeChromSizes.order.length;
  if (!needle) {
    elements.contigFilterHint.textContent = `${total.toLocaleString("en")} contigs.`;
  } else if (matches.length) {
    elements.contigFilterHint.textContent =
      `${matches.length.toLocaleString("en")} of ${total.toLocaleString("en")} contigs match “${contigFilterText.trim()}”.`;
  } else {
    elements.contigFilterHint.textContent = `No contigs match “${contigFilterText.trim()}”.`;
  }
}

/** @param {{order: string[], sizes: Map<string, number>}} chromSizes */
function fillChromosomeSelect(chromSizes) {
  activeChromSizes = chromSizes;
  elements.contigFilter.placeholder = `Filter ${chromSizes.order.length.toLocaleString("en")} contigs`;
  renderContigOptions("*");
}

/** @param {string} contig */
function selectContig(contig) {
  if (
    contig === currentContig &&
    (contig === "" || renderedContigs.has(contig))
  ) {
    if (elements.chromosomeSelect.value !== contig) {
      elements.chromosomeSelect.value = contig;
    }
    return;
  }
  currentContig = contig;
  renderContigOptions(contig);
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
  const isDev = import.meta.env.DEV;
  const study = (isDev || import.meta.env.MODE === "study") && !query.has("demo");
  const replicates = query.has("replicates");
  const perTrackAtac = query.get("atacScale") === "per-track";
  const requestedRna = query.has("rna") ? query.getAll("rna") : rnaStructures;
  const selectedRna = rnaStructures.filter((structure) => requestedRna.includes(structure));
  const requestedAnnotations = query.getAll("annotation");
  const selectedAnnotations = studyAnnotations.filter(({ id }) =>
    requestedAnnotations.includes(id) && (id !== "repeats" || localAssets.repeatIndex),
  ).map(({ id }) => id);
  const directory = study ? (isDev ? "__local/genome" : "genome") : "demo/genome";

  const customAtacUrl = import.meta.env.VITE_ATAC_BASE_URL || "";
  const atacUrl = customAtacUrl || bioStudiesAtacUrl;
  // A custom mirror is streamed in development just like the production
  // BioStudies source. Local files are used only when no mirror is configured.
  const streamAtac = study && (Boolean(customAtacUrl) || !isDev);
  // `atac` is the aggregate local flag. The more specific flags let a local
  // replicate set work even when condition-mean files were not generated.
  const localAtacReplicates =
    localAssets.atac === true || localAssets.atacReplicates === true;
  const localAtacMeans =
    localAssets.atac === true || localAssets.atacMeans === true;
  // Condition mode needs mean/shared outputs; replicate mode needs the eight
  // replicate BigWigs. A partial local set may support only one mode.
  const localAtacForMode = replicates ? localAtacReplicates : localAtacMeans;
  const atacAvailable = study && (streamAtac || localAtacForMode);
  const atac = atacAvailable && query.get("atac") !== "0";
  const meanAtacFromReplicates = streamAtac || !localAtacMeans;
  const wgbs = study && query.get("wgbs") !== "0";
  // RNA BigWigs are bundled with the site because Zenodo throttles the many
  // concurrent range requests. An optional mirror can override the local copy.
  const rnaBaseUrl = import.meta.env.VITE_RNA_BASE_URL || "";

  const trackUrl = (file) => {
    if (study && file === "reference.fa" && (!isDev || !localAssets.fasta)) {
      return import.meta.env.VITE_REFERENCE_FASTA_URL || zenodoFastaUrl;
    }
    if (study && file.startsWith("RNAseq_") && file.endsWith(".bw")) {
      return rnaBaseUrl
        ? remoteRnaUrl(rnaBaseUrl, file)
        : assetUrl(`${directory}/${file}`);
    }
    if (study && streamAtac && file.startsWith("ATAC_") && file.endsWith(".bw")) {
      return new URL(file, withTrailingSlash(atacUrl)).href;
    }
    return assetUrl(`${directory}/${file}`);
  };
  must("#genome-data-sources").hidden = !study;
  const spec = study ? studyGenomeSpec(trackUrl, replicates, perTrackAtac, selectedRna, {
    atac, wgbs, selectedAnnotations, meanAtacFromReplicates,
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
    selectedRna.length && `Gold and pink show ${replicates ? "" : "mean "}forward and reverse RNA-seq coverage (CPM) on a shared y scale across RNA tracks.`,
    wgbs && (replicates ? "Lavender shows CpG methylation (0–1)." : "Lavender shows mean methylation at CpGs measured in both replicates (0–1)."),
  ].filter(Boolean).join(" ") || "No signal tracks are selected." : "The demo shows synthetic gene models, called peaks, and DNA methylation signal.";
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
  const visibilityOptions = must("#track-visibility");
  const rnaZoomHint = must("#rna-zoom-hint");
  const repeatZoomHint = must("#repeat-zoom-hint");
  const wgbsZoomHint = must("#wgbs-zoom-hint");
  if (study) {
    must("#track-mode").hidden = false;
    (replicates ? replicateLink : conditionLink).setAttribute("aria-current", "page");
    for (const [name, title, visible, available] of [
      ["atac", "ATAC-seq", atac, atacAvailable],
      ["wgbs", "WGBS", wgbs, study],
    ]) {
      if (!available) continue;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = name;
      checkbox.value = "1";
      checkbox.checked = visible;
      checkbox.disabled = true;
      const label = document.createElement("label");
      label.append(checkbox, title);
      visibilityOptions.append(label);
    }
    visibilityOptions.hidden = visibilityOptions.querySelector("label") === null;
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
      const available = id !== "repeats" || localAssets.repeatIndex === true;
      if (!available) checkbox.dataset.unavailable = "";
      const label = document.createElement("label");
      label.append(checkbox, available ? title : `${title} (index unavailable)`);
      annotationOptions.append(label);
    }
    rnaForm.hidden = false;
  }

  setStatus("Loading genome tracks…");

  // The feature index can be large. Start the browser with the embed and
  // chrom.sizes only, then load search in the background.
  const [api, chromSizes] = await Promise.all([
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
    selectContig(contig);

    const locus = contig === "*" ? "*" : formatDomain(domain, chromSizes);
    if (updateFocusedInput || document.activeElement !== elements.locusInput) {
      elements.locusInput.value = locus;
    }
    if (study) {
      const tracks = new URLSearchParams({ locus });
      if (query.get("atac") === "0") tracks.set("atac", "0");
      if (query.get("wgbs") === "0") tracks.set("wgbs", "0");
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

  elements.contigFilter.addEventListener("input", () => {
    contigFilterText = elements.contigFilter.value;
    renderContigOptions(currentContig);
    if (elements.chromosomeSelect.value) {
      showNavigationMessage();
    }
  });

  elements.contigFilter.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !elements.contigFilter.value) return;
    event.preventDefault();
    elements.contigFilter.value = "";
    contigFilterText = "";
    renderContigOptions(currentContig);
  });

  elements.chromosomeSelect.addEventListener("change", async () => {
    const value = elements.chromosomeSelect.value;
    if (!value) {
      // The disabled "Multiple contigs" option can only be selected
      // programmatically; it represents a partial multi-contig viewport.
      showNavigationMessage("This view spans multiple contigs. Choose a contig to jump to one.");
      return;
    }
    try {
      const target = parseLocus(value, chromSizes);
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

  const featureAnnouncement = must("#feature-announcement");
  let features = [];
  let featureSearchState = "loading";

  function initializeFeatureSearch() {
    createFeatureSearch({
      features,
      input: elements.featureInput,
      results: elements.featureResults,
      hint: elements.featureHint,
      announcement: featureAnnouncement,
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
    elements.featureInput.disabled = false;
    featureAnnouncement.textContent = "Feature search ready.";
    updateTrackStatus();
  }

  async function loadFeatureSearch() {
    elements.featureHint.hidden = false;
    elements.featureHint.textContent = "Loading feature index…";
    try {
      features = await loadFeatureIndex(trackUrl(study ? "features.json" : "search/features.json"));
      featureSearchState = "ready";
      initializeFeatureSearch();
    } catch (error) {
      featureSearchState = "error";
      console.error(error);
      elements.featureInput.disabled = true;
      elements.featureHint.hidden = false;
      elements.featureHint.textContent =
        "Feature search is unavailable. Locus and contig navigation still work.";
      featureAnnouncement.textContent =
        "The feature search index could not be loaded. Locus and contig navigation remain available.";
      updateTrackStatus();
    }
  }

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
    const atacChecked = formData.has("atac");
    const wgbsChecked = formData.has("wgbs");
    const visibilityChanged =
      (atacAvailable && atacChecked !== atac) ||
      (study && wgbsChecked !== wgbs);
    if (
      !visibilityChanged &&
      selection.join() === selectedRna.join() &&
      annotations.join() === selectedAnnotations.join()
    ) {
      return;
    }
    const next = new URLSearchParams((replicates ? replicateLink : conditionLink).search);
    next.delete("rna");
    for (const structure of selection) next.append("rna", structure);
    if (!selection.length) next.set("rna", "");
    next.delete("annotation");
    for (const id of annotations) next.append("annotation", id);
    if (atacAvailable) {
      if (atacChecked) next.delete("atac");
      else next.set("atac", "0");
    }
    if (study) {
      if (wgbsChecked) next.delete("wgbs");
      else next.set("wgbs", "0");
    }
    location.search = next.toString();
  });

  function readyMessage() {
    const contigs = `${chromSizes.order.length.toLocaleString("en")} contigs`;
    if (featureSearchState === "ready") {
      return `${contigs}, ${features.length.toLocaleString("en")} searchable features.`;
    }
    if (featureSearchState === "error") {
      return `${contigs}. Feature search unavailable.`;
    }
    return `${contigs}. Feature search is loading…`;
  }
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
      setStatus(`Ready. ${readyMessage()}`, "ok");
    }
  }

  api.dataLoading.subscribe(updateTrackStatus);
  updateTrackStatus();

  // Exposed for local verification and lightweight integration checks.
  window.__genomeBrowser = {
    api,
    scale,
    chromSizes,
    get features() {
      return features;
    },
  };
  // Enable only form controls. Options (such as the disabled "Multiple
  // contigs" entry) and the feature input (pending its index) stay untouched.
  document.querySelectorAll(`
    #locus-form :is(input, button):disabled,
    .select-form :is(input, select, button):disabled,
    #rna-track-form :is(input, button):disabled:not([data-unavailable])
  `).forEach((control) => { control.disabled = false; });
  must(".annotation-jump").hidden = false;
  must("#genome-zoom-help").hidden = false;
  navigation.hidden = false;
  document.documentElement.dataset.genomeBrowser = "ready";

  // Search is optional for browsing: never let its failure reject main().
  void loadFeatureSearch();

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
