import { registerLazyDataSource } from "@genome-spy/core/data/sources/lazy/lazyDataSourceRegistry.js";
import BigWigSource from "@genome-spy/core/data/sources/lazy/bigWigSource.js";
import { rnaWindowLimit } from "./study-genome.js";

// Each chunk covers a single contig. Split at every boundary so that
// replicates with different intervals contribute to the same coordinates.
export function meanBigWigIntervals(features, replicateCount) {
  const events = features.flatMap(({ start, end, score }) => [
    { position: start, delta: score, coverage: 1 },
    { position: end, delta: -score, coverage: -1 },
  ]);
  events.sort((a, b) => a.position - b.position);
  const result = [];
  let scoreSum = 0;
  let covered = 0;
  let start = events[0]?.position;
  for (const { position, delta, coverage } of events) {
    if (position > start && covered > 0) {
      result.push({ chrom: features[0].chrom, start, end: position, score: scoreSum / replicateCount });
    }
    if (position > start) start = position;
    covered += coverage;
    scoreSum = covered ? scoreSum + delta : 0;
  }
  return result;
}

class MeanBigWigSource extends BigWigSource {
  async loadWindow(domain, handles, signal) {
    if (!this.params.mean) return super.loadWindow(domain, handles, signal);
    if (handles.length !== this.params.url.length) {
      throw new Error("All BigWig replicates must load to calculate mean coverage.");
    }
    const window = await super.loadWindow(domain, handles, signal);
    if (window) {
      window.data = window.data.map((chunk) => meanBigWigIntervals(chunk, handles.length));
    }
    return window;
  }
}

class RnaBigWigSource extends MeanBigWigSource {
  #paused = false;

  onDomainChanged(domain) {
    if (domain[1] - domain[0] <= rnaWindowLimit) {
      this.#paused = false;
      super.onDomainChanged(domain);
    } else if (!this.#paused) {
      this.#paused = true;
      // Aborts the old range request and invalidates its cached viewport.
      this.reloadUrlDescriptors();
      this.publishData([], domain);
      this.setLoadingStatus("complete");
    }
  }

  async requestInterval(domain) {
    // A request queued before zooming out may still reach the debounce callback.
    if (!this.#paused && domain[1] - domain[0] <= rnaWindowLimit) {
      await super.requestInterval(domain);
    }
  }
}

registerLazyDataSource((params) => params?.type === "rnaBigWig", RnaBigWigSource);

registerLazyDataSource((params) => params?.type === "meanBigWig", MeanBigWigSource);
