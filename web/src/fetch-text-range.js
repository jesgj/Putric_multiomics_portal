import { scheduleRead } from "./ebi-queue.js";

const MAX_ATTEMPTS = 4;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 15_000;

/**
 * Parse Retry-After as either delta-seconds or an HTTP date.
 *
 * @param {string | null} value
 * @returns {number | undefined}
 */
function parseRetryAfter(value) {
  const text = value?.trim();
  if (!text) return undefined;
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const date = Date.parse(text);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/**
 * @param {number} attempt 1-based attempt number
 * @param {number | undefined} retryAfterMs
 */
export function retryDelay(attempt, retryAfterMs) {
  if (retryAfterMs !== undefined) return Math.min(MAX_DELAY_MS, retryAfterMs);
  const exponential = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1));
  // Jitter avoids synchronized retries from many tracks.
  return exponential * (0.7 + Math.random() * 0.6);
}

/** @param {Response} response */
async function cancelBody(response) {
  const cancellation = response.body?.cancel();
  if (cancellation) await cancellation.catch(() => {});
}

/**
 * @param {number} milliseconds
 * @param {AbortSignal} signal
 */
export function sleep(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * @param {string} url
 * @param {string} label
 * @param {number} size
 * @param {number} start
 * @param {number} end
 * @param {AbortSignal} signal
 */
export async function fetchTextRange(url, label, size, start, end, signal) {
  const range = `bytes=${start}-${end - 1}`;
  const contentRange = `bytes ${start}-${end - 1}/${size}`;
  const expectedLength = end - start;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let retryAfterMs;
    let body;
    try {
      signal.throwIfAborted();
      body = await scheduleRead(url, signal, async () => {
        const response = await fetch(url, {
          headers: { Range: range },
          credentials: "omit",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        });
        if (response.status !== 206) {
          retryAfterMs = parseRetryAfter(response.headers.get("Retry-After"));
          await cancelBody(response);
          if (response.status === 429 || response.status >= 500) {
            throw new TypeError(`Server returned HTTP ${response.status}`);
          }
          throw new Error(`expected HTTP 206, received ${response.status}`);
        }
        const actualRange = response.headers.get("Content-Range");
        const actualLength = response.headers.get("Content-Length");
        if ((actualRange && actualRange !== contentRange) || (actualLength && Number(actualLength) !== expectedLength)) {
          await cancelBody(response);
          throw new Error("Server returned an unexpected byte range");
        }
        return response.arrayBuffer();
      });
    } catch (error) {
      signal.throwIfAborted();
      const retryable = error instanceof TypeError || error.name === "TimeoutError";
      if (retryable && attempt < MAX_ATTEMPTS) {
        await sleep(retryDelay(attempt, retryAfterMs), signal);
        signal.throwIfAborted();
        continue;
      }
      throw new Error(`${label}: ${error.message}`, { cause: error });
    }
    if (body.byteLength !== expectedLength) {
      throw new Error(`${label}: byte count differs from the index`);
    }
    return new TextDecoder().decode(body);
  }
  throw new Error(`${label}: request failed`);
}
