import { embed } from "@genome-spy/core";
import "./genome-browser.css";
import {
  contigForDomain,
  formatDomain,
  formatLocus,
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
  elements.status.textContent = text;
  elements.status.dataset.tone = tone;
}

/** @param {string} [text] */
function showNavigationMessage(text = "") {
  elements.navigationMessage.textContent = text;
  elements.navigationMessage.hidden = !text;
}

/** @param {{order: string[], sizes: Map<string, number>}} chromSizes */
function fillChromosomeSelect(chromSizes) {
  elements.chromosomeSelect.replaceChildren();
  elements.chromosomeSelect.append(new Option("Whole genome", "*"));
  for (const contig of chromSizes.order) {
    const size = chromSizes.sizes.get(contig);
    elements.chromosomeSelect.append(
      new Option(`${contig} (${size.toLocaleString()} bp)`, contig),
    );
  }
}

async function main() {
  const specUrl = assetUrl("demo/genome/spec.json");
  const chromSizesUrl = assetUrl("demo/genome/chrom.sizes");
  const featureIndexUrl = assetUrl("demo/genome/search/features.json");

  setStatus("Loading synthetic tracks…");

  const [api, chromSizes, features] = await Promise.all([
    embed(elements.container, specUrl, {
      wheelBehavior: "cooperative",
      onError(error) {
        console.error(error);
        setStatus("GenomeSpy reported an error.", "error");
        showNavigationMessage(error?.message ?? String(error));
        return true;
      },
    }),
    loadChromSizes(chromSizesUrl),
    loadFeatureIndex(featureIndexUrl),
  ]);

  const scale = api.getScaleResolutionByName("locus");
  if (!scale) {
    throw new Error('The specification is missing the named "locus" scale.');
  }

  fillChromosomeSelect(chromSizes);

  let syncScheduled = false;
  function syncFromScale() {
    const domain = scale.getComplexDomain();
    if (!Array.isArray(domain)) {
      return;
    }

    const contig = contigForDomain(domain);
    elements.chromosomeSelect.value = contig;

    if (document.activeElement !== elements.locusInput) {
      elements.locusInput.value =
        contig === "*" ? "*" : formatDomain(domain, chromSizes);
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
    elements.locusInput.value = formatLocus(target);
    elements.chromosomeSelect.value = target.wholeGenome
      ? "*"
      : target.chrom;
  }

  elements.locusForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const target = parseLocus(elements.locusInput.value, chromSizes);
      await navigate(target);
    } catch (error) {
      showNavigationMessage(error?.message ?? String(error));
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
    defaultHint: "Try GENE_A, GENE_B, or peak_1.",
    onSelect: async (feature) => {
      try {
        await navigate(locusForFeature(feature, chromSizes));
      } catch (error) {
        showNavigationMessage(error?.message ?? String(error));
      }
    },
  });

  scale.addEventListener("domain", scheduleSync);
  syncFromScale();

  setStatus(
    `Ready. ${chromSizes.order.length} contigs, ${features.length} searchable synthetic features.`,
    "ok",
  );

  // Exposed for local verification and lightweight integration checks.
  window.__syntheticGenomeBrowser = {
    api,
    scale,
    chromSizes,
    features,
  };
  document.documentElement.dataset.genomeBrowser = "ready";

  window.addEventListener(
    "pagehide",
    () => {
      try {
        api.finalize();
      } catch (error) {
        console.error(error);
      }
    },
    { once: true },
  );
}

void main().catch((error) => {
  console.error(error);
  setStatus("The synthetic genome browser could not start.", "error");
  showNavigationMessage(error?.message ?? String(error));
});
