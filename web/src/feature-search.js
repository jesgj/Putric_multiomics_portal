/**
 * Feature search over the browser’s JSON index, independent of the current locus.
 */

const DEFAULT_LIMIT = 8;
const RANK_COUNT = 6;
const INPUT_DEBOUNCE_MS = 120;
const chromCollator = new Intl.Collator(undefined, { numeric: true });
const idCollator = new Intl.Collator();

/**
 * Lower-cased search fields are computed once per feature object. A WeakMap
 * keeps the cached fields out of the public feature shape.
 *
 * @type {WeakMap<Feature, {id: string, name: string, type: string, chrom: string}>}
 */
const searchFields = new WeakMap();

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

/** @param {Feature} feature */
function fieldsFor(feature) {
  let fields = searchFields.get(feature);
  if (!fields) {
    const id = typeof feature.id === "string" ? feature.id : String(feature.id ?? "");
    const name = typeof feature.name === "string" ? feature.name : id;
    const type = typeof feature.type === "string" ? feature.type : "feature";
    const chrom = typeof feature.chrom === "string" ? feature.chrom : String(feature.chrom ?? "");
    fields = {
      id: id.toLowerCase(),
      name: name.toLowerCase(),
      type: type.toLowerCase(),
      chrom: chrom.toLowerCase(),
    };
    searchFields.set(feature, fields);
  }
  return fields;
}

/**
 * Load and validate the browser’s feature index.
 *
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

  const features = payload.features.map((feature, index) => {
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

  // Precompute the lower-cased fields before the search UI is enabled.
  for (const feature of features) fieldsFor(feature);

  return features;
}

/**
 * @param {Feature} feature
 * @returns {string}
 */
export function formatFeatureLocation(feature) {
  return `${feature.chrom}:${feature.start + 1}-${feature.end}`;
}

/**
 * Compare features within a rank bucket, matching the previous sort order.
 *
 * @param {Feature} a
 * @param {Feature} b
 */
function compareFeatures(a, b) {
  return (
    chromCollator.compare(a.chrom, b.chrom) ||
    a.start - b.start ||
    idCollator.compare(a.id, b.id)
  );
}

/**
 * Insert into a bounded, sorted bucket. Only enough entries for the requested
 * result limit are retained, so a broad query never sorts the whole index.
 *
 * @param {{feature: Feature}[]} bucket
 * @param {Feature} feature
 * @param {number} limit
 */
function insertRanked(bucket, feature, limit) {
  const last = bucket.at(-1);
  if (bucket.length >= limit && last && compareFeatures(feature, last.feature) >= 0) {
    return;
  }

  let low = 0;
  let high = bucket.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (compareFeatures(bucket[middle].feature, feature) < 0) low = middle + 1;
    else high = middle;
  }
  bucket.splice(low, 0, { feature });
  if (bucket.length > limit) bucket.pop();
}

/**
 * Rank features by exact identifier, prefix, and substring matches.
 *
 * Matches are collected into bounded rank buckets and only the selected
 * results are ordered, so typing does not sort the full index on every input.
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

  const maximum = Number.isFinite(limit)
    ? Math.max(0, Math.trunc(limit))
    : DEFAULT_LIMIT;
  if (maximum === 0) {
    return [];
  }

  const buckets = Array.from({ length: RANK_COUNT }, () => []);
  for (const feature of features) {
    const fields = fieldsFor(feature);

    let rank = Number.POSITIVE_INFINITY;
    if (fields.id === needle) {
      rank = 0;
    } else if (fields.name === needle) {
      rank = 1;
    } else if (fields.id.startsWith(needle)) {
      rank = 2;
    } else if (fields.name.startsWith(needle)) {
      rank = 3;
    } else if (fields.id.includes(needle) || fields.name.includes(needle)) {
      rank = 4;
    } else if (fields.type.includes(needle) || fields.chrom.includes(needle)) {
      rank = 5;
    }

    if (rank !== Number.POSITIVE_INFINITY) {
      insertRanked(buckets[rank], feature, maximum);
    }
  }

  const result = [];
  for (const bucket of buckets) {
    for (const { feature } of bucket) {
      result.push(feature);
      if (result.length >= maximum) return result;
    }
  }
  return result;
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
  let renderTimer;

  function showHint(text) {
    hint.hidden = false;
    hint.textContent = text;
    results.replaceChildren();
  }

  function render() {
    clearTimeout(renderTimer);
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

  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(render, INPUT_DEBOUNCE_MS);
  }

  input.addEventListener("input", scheduleRender);
  input.form?.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(renderTimer);
    render();
    if (currentMatches.length > 0) {
      void onSelect(currentMatches[0]);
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
