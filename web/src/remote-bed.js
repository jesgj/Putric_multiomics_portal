import IntervalUrlSource from "@genome-spy/core/data/sources/lazy/intervalUrlSource.js";
import { registerLazyDataSource } from "@genome-spy/core/data/sources/lazy/lazyDataSourceRegistry.js";
import { fetchTextRange } from "./fetch-text-range.js";
import { repeatWindowLimit } from "./study-genome.js";

async function getFile(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Could not load ${url}: HTTP ${response.status}`);
  return response;
}

export function parseBed(text) {
  const records = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || /^(#|(?:track|browser)\s)/.test(line)) continue;
    const [chrom, start, end, name, kimura] = line.split("\t", 5);
    if (!/^\d+$/.test(start) || !/^\d+$/.test(end) || Number(start) >= Number(end)) {
      throw new Error("Invalid BED interval in annotation track");
    }
    records.push({
      chrom, chromStart: Number(start), chromEnd: Number(end), name: name ?? "",
      ...(kimura && Number.isFinite(Number(kimura)) && { kimura: Number(kimura) }),
    });
  }
  return records;
}

export function bedByteRanges(index, intervals) {
  const ranges = [];
  for (const { chrom, startPos, endPos } of intervals) {
    if (startPos >= endPos || !Object.hasOwn(index.contigs, chrom)) continue;
    const blocks = index.contigs[chrom];
    let low = 0;
    let high = blocks.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (blocks[middle][1] <= startPos) low = middle + 1;
      else high = middle;
    }
    const first = low;
    while (low < blocks.length && blocks[low][0] < endPos) low++;
    if (first < low) ranges.push([blocks[first][2], blocks[low - 1][3]]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of ranges) {
    const previous = merged.at(-1);
    if (previous && start - previous[1] <= 65_536) previous[1] = Math.max(end, previous[1]);
    else merged.push([start, end]);
  }
  return merged;
}

export async function readIndexedBed(url, index, intervals, signal) {
  const ranges = bedByteRanges(index, intervals);
  const byChrom = new Map(intervals.map((interval) => [interval.chrom, interval]));
  const data = [];
  for (let offset = 0; offset < ranges.length; offset += 4) {
    const chunks = await Promise.all(ranges.slice(offset, offset + 4).map(async ([start, end]) => {
      const text = await fetchTextRange(url, "RepeatMasker", index.size, start, end, signal);
      return parseBed(text).filter(({ chrom, chromStart, chromEnd }) => {
        const interval = byChrom.get(chrom);
        return interval && interval.startPos < interval.endPos && chromStart < interval.endPos && chromEnd > interval.startPos;
      });
    }));
    data.push(...chunks);
  }
  return data;
}

class RemoteBedSource extends IntervalUrlSource {
  #paused = false;

  constructor(params, view) {
    super(view, "x");
    this.params = { ...params, debounce: 250, debounceMode: "domain", windowSize: repeatWindowLimit };
    this.setupUrlLoading({
      singleUrl: true,
      loadModules: async () => {},
      createHandle: async ({ url, indexUrl }) => {
        if (!indexUrl) return { records: parseBed(await (await getFile(url)).text()) };
        const index = await (await getFile(indexUrl)).json();
        if (index.version !== 1) throw new Error("Unsupported RepeatMasker index version");
        return { url, index };
      },
    });
  }

  onDomainChanged(domain) {
    if (!this.params.indexUrl) {
      if (!this._lastLoadedDomain) void this.requestInterval([0, this.genome.totalSize]);
      return;
    }
    if (domain[1] - domain[0] <= repeatWindowLimit) {
      this.#paused = false;
      super.onDomainChanged(domain);
    } else if (!this.#paused) {
      this.#paused = true;
      this.reloadUrlDescriptors();
      this.publishData([], domain);
      this.setLoadingStatus("complete");
    }
  }

  async requestInterval(domain, windowSize) {
    if (!this.#paused) await super.requestInterval(domain, windowSize);
  }

  async loadWindow(interval, [{ url, records, index }], signal) {
    if (records) {
      for (const { chrom, chromEnd } of records) {
        const reference = this.genome.getChromosome(chrom);
        if (!reference || reference.name !== chrom || chromEnd > reference.size) {
          throw new Error(`Annotation BED interval outside Dec23: ${chrom}:${chromEnd}`);
        }
      }
      return { interval, data: [records] };
    }
    const intervals = this.genome.continuousToDiscreteChromosomeIntervals(interval);
    return { interval, data: await readIndexedBed(url, index, intervals, signal) };
  }
}

registerLazyDataSource((params) => params?.type === "remoteBed", RemoteBedSource);
