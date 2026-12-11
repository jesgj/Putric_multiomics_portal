import IntervalUrlSource from "@genome-spy/core/data/sources/lazy/intervalUrlSource.js";
import { registerLazyDataSource } from "@genome-spy/core/data/sources/lazy/lazyDataSourceRegistry.js";
import { wgbsBedGraphUrl, wgbsWindowLimit } from "./study-genome.js";

// Each index block starts and ends on a line boundary. Its genomic and byte
// coordinates are both half-open.
function findBlocks(blocks, start, end) {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (blocks[middle][1] <= start) low = middle + 1;
    else high = middle;
  }
  const first = low;
  while (low < blocks.length && blocks[low][0] < end) low++;
  return low > first ? [blocks[first][2], blocks[low - 1][3]] : undefined;
}

async function fetchBedGraph(sample, { size }, start, end, signal) {
  const range = `bytes=${start}-${end - 1}`;
  const contentRange = `bytes ${start}-${end - 1}/${size}`;
  const expectedLength = end - start;
  for (let attempt = 1; ; attempt++) {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    let body;
    try {
      const response = await fetch(wgbsBedGraphUrl(sample), {
        headers: { Range: range }, credentials: "omit", signal: requestSignal,
      });
      if (response.status !== 206) {
        await response.body?.cancel();
        if (response.status === 429 || response.status >= 500) {
          throw new TypeError(`BioStudies returned HTTP ${response.status}`);
        }
        throw new Error(`expected HTTP 206, received ${response.status}`);
      }
      const actualRange = response.headers.get("Content-Range");
      const actualLength = response.headers.get("Content-Length");
      if ((actualRange && actualRange !== contentRange) || (actualLength && Number(actualLength) !== expectedLength)) {
        await response.body?.cancel();
        throw new Error("BioStudies returned an unexpected byte range");
      }
      body = await response.arrayBuffer();
    } catch (error) {
      signal.throwIfAborted();
      if (attempt < 3 && (error instanceof TypeError || error.name === "TimeoutError")) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
        signal.throwIfAborted();
        continue;
      }
      throw new Error(`WGBS ${sample}: ${error.message}`, { cause: error });
    }
    if (body.byteLength !== expectedLength) {
      throw new Error(`WGBS ${sample}: byte count differs from the index`);
    }
    return new TextDecoder().decode(body);
  }
}

export async function readWgbsRegion(sample, entry, intervals, signal) {
  const ranges = [];
  const byChrom = new Map();
  for (const { chrom, startPos, endPos } of intervals) {
    const contig = entry.contigs[chrom];
    if (!contig || startPos >= endPos) continue;
    const range = findBlocks(contig.blocks, startPos, endPos);
    if (range) {
      ranges.push(range);
      byChrom.set(chrom, { startPos, endPos });
    }
  }
  const records = new Map([...byChrom.keys()].map((chrom) => [chrom, []]));
  if (!ranges.length) return records;
  // The byte index follows Dec23 contig order. One request covers all selected
  // blocks, including the case where the viewport straddles a contig boundary.
  const text = await fetchBedGraph(sample, entry, ranges[0][0], ranges.at(-1)[1], signal);
  for (const line of text.trimEnd().split("\n")) {
    const [chrom, rawStart, rawEnd, percent, methylated, unmethylated] = line.split("\t");
    const interval = byChrom.get(chrom);
    if (!interval) continue;
    const start = Number(rawStart);
    const end = Number(rawEnd);
    if (end > interval.startPos && start < interval.endPos) {
      records.get(chrom).push({
        chrom, start, end, score: Number(percent) / 100,
        methylated: Number(methylated), unmethylated: Number(unmethylated), cpgCount: 1,
      });
    }
  }
  return records;
}

export function meanSharedCpGs(first, second) {
  const rows = [];
  let left = 0;
  let right = 0;
  while (left < first.length && right < second.length) {
    const a = first[left];
    const b = second[right];
    const order = a.start - b.start || a.end - b.end;
    if (order === 0) {
      const depthA = a.methylated + a.unmethylated;
      const depthB = b.methylated + b.unmethylated;
      if (depthA && depthB) {
        rows.push({
          chrom: a.chrom, start: a.start, end: a.end, cpgCount: 1,
          score: (a.methylated / depthA + b.methylated / depthB) / 2,
        });
      }
    }
    if (order <= 0) left++;
    if (order >= 0) right++;
  }
  return rows;
}

function overviewRows(index, sample) {
  const bins = sample
    ? Object.entries(index.samples[sample].contigs).map(([chrom, entry]) => [chrom, entry.bins])
    : Object.entries(index.mean);
  return bins.map(([chrom, rows]) => rows.map(([start, end, score, cpgCount]) => ({
    chrom, start, end, score, cpgCount,
  })));
}

const cachedIndexes = new Map();

function loadIndex(url) {
  if (!cachedIndexes.has(url)) {
    const index = fetch(url, { signal: AbortSignal.timeout(15000) }).then(async (response) => {
      if (!response.ok) throw new Error(`WGBS index unavailable: HTTP ${response.status}`);
      const result = await response.json();
      if (result.version !== 1) throw new Error("Unsupported WGBS index version");
      return result;
    }).catch((error) => {
      cachedIndexes.delete(url);
      throw error;
    });
    cachedIndexes.set(url, index);
  }
  return cachedIndexes.get(url);
}

class WgbsBedGraphSource extends IntervalUrlSource {
  #showSummary;

  constructor(params, view) {
    super(view, "x");
    this.params = { ...params, debounce: 250, debounceMode: "domain", windowSize: wgbsWindowLimit };
    this.setupUrlLoading({
      singleUrl: true,
      loadModules: async () => {},
      createHandle: ({ url }) => loadIndex(url),
    });
  }

  onDomainChanged(domain) {
    const summary = domain[1] - domain[0] > wgbsWindowLimit;
    const changedMode = summary !== this.#showSummary;
    this.#showSummary = summary;
    if (changedMode) this.invalidateData();
    if (summary) {
      if (changedMode || !this._lastLoadedDomain) {
        void this.requestInterval([0, this.genome.totalSize], this.genome.totalSize);
      }
    } else if (changedMode) {
      void this.requestInterval(this.getChangedWindow(domain, wgbsWindowLimit, true), wgbsWindowLimit);
    } else {
      super.onDomainChanged(domain);
    }
  }

  async loadWindow(interval, [index], signal) {
    const { sample } = this.params;
    if (this.#showSummary) return { interval, data: overviewRows(index, sample) };
    const intervals = this.genome.continuousToDiscreteChromosomeIntervals(interval);
    const samples = sample ? [sample] : Object.keys(index.samples);
    const [first, second] = await Promise.all(samples.map((name) => readWgbsRegion(name, index.samples[name], intervals, signal)));
    const data = intervals.map(({ chrom }) => {
      const rows = first.get(chrom) ?? [];
      return sample ? rows : meanSharedCpGs(rows, second.get(chrom) ?? []);
    });
    return { interval, data };
  }
}

registerLazyDataSource((params) => params?.type === "wgbsBedGraph", WgbsBedGraphSource);
