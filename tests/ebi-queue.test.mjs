import test from "node:test";
import assert from "node:assert/strict";
import { scheduleRead } from "../web/src/ebi-queue.js";

test("EBI reads share two slots, skip cancelled work and recover after errors", async () => {
  const base = "https://ftp.ebi.ac.uk/";
  const started = [];
  const releases = [];
  const request = (name, signal) => scheduleRead(base + name, signal, () => {
    started.push(name);
    return new Promise((resolve, reject) => releases.push({ resolve, reject }));
  });
  const a = request("atac");
  const b = request("wgbs");
  const controller = new AbortController();
  const stale = request("old", controller.signal);
  const c = request("new");
  controller.abort();
  await assert.rejects(stale, { name: "AbortError" });
  assert.equal(await scheduleRead("/local", null, async () => 1), 1);
  assert.deepEqual(started, ["atac", "wgbs"]);
  releases[0].reject(new TypeError("NetworkError"));
  await assert.rejects(a, TypeError);
  assert.deepEqual(started, ["atac", "wgbs", "new"]);
  releases[1].resolve(2);
  releases[2].resolve(3);
  assert.deepEqual(await Promise.all([b, c]), [2, 3]);
});
