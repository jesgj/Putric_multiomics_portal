// One FIFO per viewer, shared by ATAC and WGBS. Keep the slot until the
// response body has been consumed, not just until the headers arrive.
const pending = new Set();
let active = 0;
const limit = 2;

function drain() {
  while (active < limit && pending.size) {
    const next = pending.values().next().value;
    pending.delete(next);
    active++;
    next();
  }
}

export const isEbi = url => String(url).startsWith("https://ftp.ebi.ac.uk/");

export function scheduleRead(url, signal, read) {
  if (!isEbi(url)) return read();
  return new Promise((resolve, reject) => {
    function cancel() {
      pending.delete(run);
      reject(signal.reason);
    }
    async function run() {
      signal?.removeEventListener("abort", cancel);
      try {
        resolve(await read());
      } catch (error) {
        reject(error);
      } finally {
        active--;
        drain();
      }
    }
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    pending.add(run);
    drain();
  });
}
