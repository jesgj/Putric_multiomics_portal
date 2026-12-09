import { embed } from "@genome-spy/core";
import "./portal.css";
import "./genome-browser.css";
import { studyGenomeSpec, studyLocus } from "./study-genome.js";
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
  const replicates = query.has("replicates");
  const perTrackAtac = query.get("atacScale") === "per-track";
  const directory = study ? (import.meta.env.DEV ? "__local/genome" : "genome") : "demo/genome";
  const trackUrl = (file) => {
    if (study && !import.meta.env.DEV && file === "reference.fa" && import.meta.env.VITE_REFERENCE_FASTA_URL) {
      return import.meta.env.VITE_REFERENCE_FASTA_URL;
    }
    const wgbsUrl = import.meta.env.VITE_WGBS_BASE_URL;
    if (study && !import.meta.env.DEV && wgbsUrl && file.startsWith("WGBS_")) {
      return new URL(file, wgbsUrl.replace(/\/?$/, "/")).href;
    }
    return assetUrl(`${directory}/${file}`);
  };
  const spec = study ? studyGenomeSpec(trackUrl, replicates, perTrackAtac) : trackUrl("spec.json");
  const example = study ? "mikado.scaffold_1G17 or SPG7" : "GENE_A or peak_1";
  const label = study ? "Physalia utriculus · Dec23" : "Synthetic demo";
  document.title = `${label} · Genome browser`;
  must("#assembly-label").textContent = label;
  must("#study-description").textContent = study
    ? "Dec23 reference and gene models, ATAC-seq (E-MTAB-17264), and WGBS (E-MTAB-17267)."
    : "Synthetic gene models, ATAC peaks, and WGBS signal.";
  const atacScaleDescription = perTrackAtac ? "an independent RPGC scale for each track" : "a shared RPGC scale";
  must("#track-key").textContent = study
    ? replicates
      ? `Blue shows ATAC signal on ${atacScaleDescription}, mint shows called peaks, and lavender shows CpG methylation (0–1).`
      : `Blue shows mean ATAC signal on ${atacScaleDescription}, mint shows peak regions shared by both replicates, and lavender shows mean methylation at CpGs measured in both (0–1).`
    : "The demo shows synthetic gene models, called peaks, and DNA methylation signal.";
  must("#gene-start-key").hidden = !study;
  elements.locusInput.placeholder = study ? studyLocus : "chr1:1-500";
  elements.featureInput.placeholder = study ? "SPG7" : "GENE_A";
  if (study) must('label[for="feature-query"]').textContent = "Gene ID or name";

  const conditionLink = must("#condition-tracks");
  const replicateLink = must("#replicate-tracks");
  const atacScaleLink = must("#atac-scale-mode");
  if (study) {
    must("#track-mode").hidden = false;
    (replicates ? replicateLink : conditionLink).setAttribute("aria-current", "page");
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
  if (study) {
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

  let syncScheduled = false;
  function syncFromScale(updateFocusedInput = false) {
    const domain = scale.getComplexDomain();
    if (!Array.isArray(domain)) {
      return;
    }

    const contig = contigForDomain(domain, chromSizes);
    elements.chromosomeSelect.value = contig;

    const locus = contig === "*" ? "*" : formatDomain(domain, chromSizes);
    if (updateFocusedInput || document.activeElement !== elements.locusInput) {
      elements.locusInput.value = locus;
    }
    if (study) {
      const tracks = new URLSearchParams({ locus });
      if (perTrackAtac) tracks.set("atacScale", "per-track");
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

  const readyMessage = `${chromSizes.order.length.toLocaleString("en")} contigs, ${features.length.toLocaleString("en")} searchable features.`;
  function updateTrackStatus() {
    const sources = api.dataLoading.getSnapshot();
    const failure = sources.find((source) => source.status === "error");
    if (failure) {
      setStatus("Some tracks could not load. Reload the page to try again.", "error");
    } else if (sources.some((source) => source.status === "loading")) {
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
  document.querySelectorAll(".browser-toolbar :disabled, #feature-query:disabled")
    .forEach((control) => { control.disabled = false; });
  must(".annotation-jump").hidden = false;
  must("#genome-zoom-help").hidden = false;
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
