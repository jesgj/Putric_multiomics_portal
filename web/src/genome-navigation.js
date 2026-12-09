/**
 * Coordinate parsing, validation, and navigation helpers for the
 * GenomeSpy browser.
 *
 * Human-readable locus strings are 1-based inclusive. GenomeSpy's locus scale
 * and the bundled BED/bedGraph assets use 0-based half-open intervals.
 */

const LOCUS_PATTERN = /^([^:\s]+)(?::(\d+|\d{1,3}(?:,\d{3})+)(?:-(\d+|\d{1,3}(?:,\d{3})+))?)?$/;
const CROSS_CONTIG_PATTERN = /^([^:\s]+):([\d,]+)-([^:\s]+):([\d,]+)$/;

export class LocusParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "LocusParseError";
  }
}

/**
 * Load a two-column chrom.sizes file.
 *
 * @param {string} url
 * @returns {Promise<{order: string[], sizes: Map<string, number>}>}
 */
export async function loadChromSizes(url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) {
    throw new Error(`Could not load chrom.sizes: HTTP ${response.status}`);
  }

  const order = [];
  const sizes = new Map();
  const lines = (await response.text()).split(/\r?\n/);

  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const fields = line.split(/\s+/);
    if (fields.length < 2) {
      throw new Error(`chrom.sizes line ${index + 1} is missing a size`);
    }

    const [contig, sizeText] = fields;
    const size = Number(sizeText);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error(
        `chrom.sizes line ${index + 1} has an invalid size for ${contig}`,
      );
    }
    if (sizes.has(contig)) {
      throw new Error(`chrom.sizes contains duplicate contig ${contig}`);
    }

    order.push(contig);
    sizes.set(contig, size);
  }

  if (order.length === 0) {
    throw new Error("chrom.sizes contains no contigs");
  }

  return { order, sizes };
}

/**
 * Parse a human-readable locus.
 *
 * Accepted forms:
 *   *                whole genome
 *   chr1             whole contig
 *   chr1:101         one position, expanded to a small window
 *   chr1:101-200     1-based inclusive interval
 *
 * @param {string} value
 * @param {{order: string[], sizes: Map<string, number>}} chromSizes
 * @returns {{
 *   chrom: string,
 *   endChrom?: string,
 *   start: number,
 *   end: number,
 *   wholeGenome: boolean,
 *   wholeChromosome: boolean,
 *   point: boolean
 * }}
 */
export function parseLocus(value, chromSizes) {
  const text = String(value ?? "").trim();
  if (!text) {
    throw new LocusParseError("Enter a locus, for example chr1:101-200.");
  }

  if (text === "*" || text.toLowerCase() === "genome") {
    return {
      chrom: "",
      start: 0,
      end: 0,
      wholeGenome: true,
      wholeChromosome: false,
      point: false,
    };
  }

  const crossContig = CROSS_CONTIG_PATTERN.exec(text);
  if (crossContig) {
    const [, chrom, start, endChrom, end] = crossContig;
    if (chrom === endChrom) return parseLocus(`${chrom}:${start}-${end}`, chromSizes);
    const left = parseLocus(`${chrom}:${start}-${start}`, chromSizes);
    const right = parseLocus(`${endChrom}:${end}-${end}`, chromSizes);
    if (chromSizes.order.indexOf(chrom) > chromSizes.order.indexOf(endChrom)) {
      throw new LocusParseError("The interval end must not precede its start.");
    }
    return { ...left, endChrom, end: right.end };
  }

  const match = LOCUS_PATTERN.exec(text);
  if (!match) {
    throw new LocusParseError(
      "Use a contig name or a 1-based interval such as chr1:101-200.",
    );
  }

  const chrom = match[1];
  const size = chromSizes.sizes.get(chrom);
  if (size === undefined) {
    throw new LocusParseError(
      `Unknown contig "${chrom}". Choose a name from the Contig list.`,
    );
  }

  if (!match[2]) {
    return {
      chrom,
      start: 0,
      end: size,
      wholeGenome: false,
      wholeChromosome: true,
      point: false,
    };
  }

  const [, , startText, endText] = match;
  const start1 = Number(startText.replaceAll(",", ""));
  const end1 = endText === undefined ? start1 : Number(endText.replaceAll(",", ""));

  if (!Number.isSafeInteger(start1) || !Number.isSafeInteger(end1)) {
    throw new LocusParseError("Locus coordinates must be integers.");
  }
  if (start1 < 1) {
    throw new LocusParseError("Locus coordinates are 1-based; start at 1.");
  }
  if (end1 < start1) {
    throw new LocusParseError("The interval end must not precede its start.");
  }
  if (end1 > size) {
    throw new LocusParseError(
      `${chrom} has ${size} bases; ${end1} is outside the contig.`,
    );
  }

  if (endText === undefined) {
    const position0 = start1 - 1;
    const flank = 80;
    return {
      chrom,
      start: Math.max(0, position0 - flank),
      end: Math.min(size, position0 + flank + 1),
      wholeGenome: false,
      wholeChromosome: false,
      point: true,
    };
  }

  return {
    chrom,
    start: start1 - 1,
    end: end1,
    wholeGenome: false,
    wholeChromosome: false,
    point: false,
  };
}

/**
 * Format a 0-based half-open interval as a 1-based inclusive locus.
 *
 * @param {{chrom: string, endChrom?: string, start: number, end: number, wholeGenome?: boolean, wholeChromosome?: boolean}} locus
 * @returns {string}
 */
export function formatLocus(locus) {
  if (locus.wholeGenome) {
    return "*";
  }
  if (locus.wholeChromosome) {
    return locus.chrom;
  }
  const endContig = locus.endChrom ? `${locus.endChrom}:` : "";
  return `${locus.chrom}:${locus.start + 1}-${endContig}${locus.end}`;
}

/**
 * Format GenomeSpy's complex locus domain for display.
 *
 * `getComplexDomain()` returns zero-based inclusive endpoints for locus
 * scales. Convert the right endpoint back to a 1-based inclusive display.
 *
 * @param {Array<{chrom?: string, pos?: number}>|undefined} domain
 * @param {{order: string[], sizes: Map<string, number>}} chromSizes
 * @returns {string}
 */
export function formatDomain(domain, chromSizes) {
  if (!Array.isArray(domain) || domain.length < 2) {
    return "";
  }

  const [left, right] = domain;
  if (!left?.chrom || !right?.chrom) {
    return "";
  }

  const leftPos = Number.isFinite(left.pos) ? left.pos : 0;
  const rightPos = Number.isFinite(right.pos)
    ? right.pos
    : (chromSizes.sizes.get(right.chrom) ?? 1) - 1;

  if (left.chrom === right.chrom) {
    const size = chromSizes.sizes.get(left.chrom);
    if (leftPos <= 0 && size !== undefined && rightPos >= size - 1) {
      return left.chrom;
    }
    return `${left.chrom}:${leftPos + 1}-${rightPos + 1}`;
  }

  return `${left.chrom}:${leftPos + 1}-${right.chrom}:${rightPos + 1}`;
}

/**
 * Return the contig to select, "*" for the whole genome, or "" for a partial
 * interval spanning multiple contigs.
 *
 * @param {Array<{chrom?: string, pos?: number}>|undefined} domain
 * @param {{order: string[], sizes: Map<string, number>}} chromSizes
 * @returns {string}
 */
export function contigForDomain(domain, chromSizes) {
  const [left, right] = domain ?? [];
  if (!left?.chrom || !right?.chrom) return "";

  if (
    left.chrom === chromSizes.order[0] &&
    right.chrom === chromSizes.order.at(-1) &&
    left.pos === 0 &&
    right.pos === chromSizes.sizes.get(right.chrom) - 1
  ) {
    return "*";
  }
  return left.chrom === right.chrom ? left.chrom : "";
}

/**
 * Zoom a named locus scale to a parsed locus.
 *
 * GenomeSpy 1.x interprets the explicit upper endpoint of `zoomTo()` as
 * inclusive, so the 0-based half-open `end` is reduced by one.
 *
 * @param {object} scale
 * @param {ReturnType<typeof parseLocus>} locus
 * @param {{order: string[], sizes: Map<string, number>}} chromSizes
 * @param {{duration?: number}} [options]
 */
export async function zoomToLocus(scale, locus, chromSizes, options = {}) {
  if (locus.wholeGenome) {
    await zoomToWholeGenome(scale, chromSizes, options);
    return;
  }

  const transition = { duration: options.duration ?? 220 };
  if (locus.wholeChromosome) {
    await scale.zoomTo([{ chrom: locus.chrom }], transition);
    return;
  }

  await scale.zoomTo(
    [
      { chrom: locus.chrom, pos: locus.start },
      { chrom: locus.endChrom ?? locus.chrom, pos: locus.end - 1 },
    ],
    transition,
  );
}

/**
 * @param {object} scale
 * @param {{order: string[], sizes: Map<string, number>}} chromSizes
 * @param {{duration?: number}} [options]
 */
export async function zoomToWholeGenome(scale, chromSizes, options = {}) {
  const first = chromSizes.order[0];
  const last = chromSizes.order[chromSizes.order.length - 1];
  if (!first || !last) {
    throw new Error("No contigs are available for whole-genome navigation.");
  }
  await scale.zoomTo(
    [{ chrom: first }, { chrom: last }],
    { duration: options.duration ?? 220 },
  );
}

/**
 * Expand a searchable feature interval into a readable viewport.
 *
 * @param {{chrom: string, start: number, end: number}} feature
 * @param {{order: string[], sizes: Map<string, number>}} chromSizes
 * @param {{flankFraction?: number, minFlank?: number}} [options]
 * @returns {ReturnType<typeof parseLocus>}
 */
export function locusForFeature(feature, chromSizes, options = {}) {
  const size = chromSizes.sizes.get(feature.chrom);
  if (size === undefined) {
    throw new LocusParseError(`Unknown contig "${feature.chrom}" in feature.`);
  }

  const span = Math.max(1, feature.end - feature.start);
  const flank = Math.max(
    options.minFlank ?? 20,
    Math.round(span * (options.flankFraction ?? 0.25)),
  );

  return {
    chrom: feature.chrom,
    start: Math.max(0, feature.start - flank),
    end: Math.min(size, feature.end + flank),
    wholeGenome: false,
    wholeChromosome: false,
    point: false,
  };
}
