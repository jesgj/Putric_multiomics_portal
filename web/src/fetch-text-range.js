export async function fetchTextRange(url, label, size, start, end, signal) {
  const range = `bytes=${start}-${end - 1}`;
  const contentRange = `bytes ${start}-${end - 1}/${size}`;
  const expectedLength = end - start;
  for (let attempt = 1; ; attempt++) {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    let body;
    try {
      const response = await fetch(url, {
        headers: { Range: range }, credentials: "omit", signal: requestSignal,
      });
      if (response.status !== 206) {
        await response.body?.cancel();
        if (response.status === 429 || response.status >= 500) {
          throw new TypeError(`Server returned HTTP ${response.status}`);
        }
        throw new Error(`expected HTTP 206, received ${response.status}`);
      }
      const actualRange = response.headers.get("Content-Range");
      const actualLength = response.headers.get("Content-Length");
      if ((actualRange && actualRange !== contentRange) || (actualLength && Number(actualLength) !== expectedLength)) {
        await response.body?.cancel();
        throw new Error("Server returned an unexpected byte range");
      }
      body = await response.arrayBuffer();
    } catch (error) {
      signal.throwIfAborted();
      if (attempt < 3 && (error instanceof TypeError || error.name === "TimeoutError")) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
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
}
