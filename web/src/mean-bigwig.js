import { registerLazyDataSource } from "@genome-spy/core/data/sources/lazy/lazyDataSourceRegistry.js";
import BigWigSource from "@genome-spy/core/data/sources/lazy/bigWigSource.js";
import { isEbi, scheduleRead } from "./ebi-queue.js";
import { retryDelay, sleep } from "./fetch-text-range.js";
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

function queuedFileClass(RemoteFile) {
  return class extends RemoteFile {
    async read(length, position, opts = {}) {
      if (!isEbi(this.url)) return super.read(length, position, opts);
      const signal = opts.signal ?? new AbortController().signal;
      for (let attempt = 1; ; attempt++) {
        try {
          return await scheduleRead(this.url, signal, () => super.read(length, position, {
            ...opts, signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          }));
        } catch (error) {
          signal.throwIfAborted();
          if (attempt >= 3 || !(error.cause instanceof TypeError || error.name === "TimeoutError")) throw error;
          await sleep(retryDelay(attempt), signal);
        }
      }
    }
  };
}

// A failed binary parse can leave a bad block in the BBI reader's cache.
// Reopen just that file and bypass the HTTP cache for one recovery attempt.
export async function recoverableHandle(open) {
  function retryable(error) {
    return error instanceof RangeError && /DataView/i.test(error.message);
  }

  const handle = await open(false).catch(error => {
    if (!retryable(error)) throw error;
    return open(true);
  });
  let reader = handle.bbi;
  async function read(method, args, opts) {
    const current = reader;
    try {
      return await current[method](...args, opts);
    } catch (error) {
      opts.signal?.throwIfAborted();
      if (!retryable(error)) throw error;
      const fresh = await open(true);
      opts.signal?.throwIfAborted();
      reader = fresh.bbi;
      return reader[method](...args, opts);
    }
  }
  return {
    ...handle,
    bbi: {
      getFeatures: (chrom, start, end, opts) => read("getFeatures", [chrom, start, end], opts),
      getFeaturesMulti: (intervals, opts) => read("getFeaturesMulti", [intervals], opts),
    },
  };
}

class MeanBigWigSource extends BigWigSource {
  // Inject the queue at the file level so header and index reads count too.
  setupUrlLoading(options) {
    super.setupUrlLoading({
      ...options,
      createHandle(descriptor, modules) {
        return recoverableHandle(reload => {
          if (!reload) return options.createHandle(descriptor, modules);
          class FreshFile extends modules.RemoteFile {
            constructor(url) {
              super(url, { overrides: { cache: "reload" } });
            }
          }
          return options.createHandle(descriptor, { ...modules, RemoteFile: FreshFile });
        });
      },
      async loadModules() {
        const modules = await options.loadModules();
        return { ...modules, RemoteFile: queuedFileClass(modules.RemoteFile) };
      },
    });
  }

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
