/**
 * Feature search over the browser’s JSON index, independent of the current locus.
 */

const DEFAULT_LIMIT = 8;

/**
 * @typedef {{
 *   id: string,
 *   name?: string,
 *   type?: string,
 *   chrom: string,
 *   start: number,
 *   end: number,
 *   strand?: string,
 *   description?: string
 * }} Feature
 */

/**
 * @param {string} url
 * @returns {Promise<Feature[]>}
 */
export async function loadFeatureIndex(url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) {
    throw new Error(`Could not load feature index: HTTP ${response.status}`);
  }

  const payload = await response.json();
  if (!Array.isArray(payload?.features)) {
    throw new Error("Feature index does not contain a features array.");
  }

  return payload.features.map((feature, index) => {
    const label = `Feature index entry ${index + 1}`;
    if (
      !feature ||
      typeof feature.id !== "string" ||
      typeof feature.chrom !== "string" ||
      !Number.isSafeInteger(feature.start) ||
      !Number.isSafeInteger(feature.end) ||
      feature.start < 0 ||
      feature.end <= feature.start
    ) {
      throw new Error(`${label} is malformed.`);
    }

    return {
      ...feature,
      name: typeof feature.name === "string" ? feature.name : feature.id,
      type: typeof feature.type === "string" ? feature.type : "feature",
    };
  });
}

/**
 * @param {Feature} feature
 * @returns {string}
 */
export function formatFeatureLocation(feature) {
  return `${feature.chrom}:${feature.start + 1}-${feature.end}`;
}

/**
 * Rank features by exact identifier, prefix, and substring matches.
 *
 * @param {Feature[]} features
 * @param {string} query
 * @param {number} [limit]
 * @returns {Feature[]}
 */
export function searchFeatures(features, query, limit = DEFAULT_LIMIT) {
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) {
    return [];
  }

  const ranked = [];
  for (const feature of features) {
    const id = feature.id.toLowerCase();
    const name = feature.name.toLowerCase();
    const type = feature.type.toLowerCase();

    let rank = Number.POSITIVE_INFINITY;
    if (id === needle) {
      rank = 0;
    } else if (name === needle) {
      rank = 1;
    } else if (id.startsWith(needle)) {
      rank = 2;
    } else if (name.startsWith(needle)) {
      rank = 3;
    } else if (id.includes(needle) || name.includes(needle)) {
      rank = 4;
    } else if (type.includes(needle) || feature.chrom.toLowerCase().includes(needle)) {
      rank = 5;
    }

    if (rank !== Number.POSITIVE_INFINITY) {
      ranked.push({ feature, rank });
    }
  }

  ranked.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.feature.chrom.localeCompare(b.feature.chrom, undefined, {
        numeric: true,
      }) ||
      a.feature.start - b.feature.start ||
      a.feature.id.localeCompare(b.feature.id),
  );

  return ranked.slice(0, limit).map(({ feature }) => feature);
}

/**
 * Wire the search input and result list.
 *
 * @param {{
 *   features: Feature[],
 *   input: HTMLInputElement,
 *   results: HTMLUListElement,
 *   hint: HTMLElement,
 *   announcement?: HTMLElement,
 *   onSelect: (feature: Feature) => void | Promise<void>,
 *   defaultHint?: string
 * }} options
 */
export function createFeatureSearch({
  features,
  input,
  results,
  hint,
  announcement,
  onSelect,
  defaultHint = "Try GENE_A, GENE_B, or peak_1.",
}) {
  let currentMatches = [];
  let announcementTimer;

  function showHint(text) {
    hint.hidden = false;
    hint.textContent = text;
    results.replaceChildren();
  }

  function render() {
    clearTimeout(announcementTimer);
    if (announcement) announcement.textContent = "";
    const query = input.value.trim();
    if (!query) {
      currentMatches = [];
      showHint(defaultHint);
      return;
    }

    currentMatches = searchFeatures(features, query);
    const count = currentMatches.length;
    const summary = count
      ? `${count} ${count === 1 ? "match" : "matches"} shown.`
      : `No feature matches “${query}”.`;
    if (announcement) announcementTimer = setTimeout(() => { announcement.textContent = summary; }, 300);
    hint.hidden = true;
    results.replaceChildren();

    if (currentMatches.length === 0) {
      const empty = document.createElement("li");
      empty.className = "feature-empty";
      empty.textContent = summary;
      results.append(empty);
      return;
    }

    for (const feature of currentMatches) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "feature-result";

      const title = document.createElement("span");
      title.className = "feature-title";
      title.textContent = feature.name;

      const meta = document.createElement("span");
      meta.className = "feature-meta";
      meta.textContent = `${feature.type} · ${formatFeatureLocation(feature)}`;

      button.append(title, meta);
      const detail = feature.description || (feature.id !== feature.name ? feature.id : "");
      if (detail) {
        const description = document.createElement("span");
        description.className = "feature-meta";
        description.textContent = detail;
        button.append(description);
      }
      button.addEventListener("click", () => {
        void onSelect(feature);
      });

      item.append(button);
      results.append(item);
    }
  }

  input.addEventListener("input", render);
  input.form?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (currentMatches.length > 0) {
      void onSelect(currentMatches[0]);
    } else {
      render();
    }
  });

  showHint(defaultHint);

  return {
    refresh: render,
    get matches() {
      return [...currentMatches];
    },
  };
}
