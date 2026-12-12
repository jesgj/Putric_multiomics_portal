import assert from "node:assert/strict";
import { test } from "node:test";
import { meanBigWigIntervals, recoverableHandle } from "../web/src/mean-bigwig.js";

const feature = (start, end, score, chrom = "chr1") => ({ chrom, start, end, score });

test("meanBigWigIntervals averages replicates with different boundaries", () => {
  assert.deepEqual(
    meanBigWigIntervals([feature(0, 10, 2), feature(5, 15, 4)], 2),
    [
      { chrom: "chr1", start: 0, end: 5, score: 1 },
      { chrom: "chr1", start: 5, end: 10, score: 3 },
      { chrom: "chr1", start: 10, end: 15, score: 2 },
    ],
  );
});

test("meanBigWigIntervals preserves gaps between covered intervals", () => {
  assert.deepEqual(
    meanBigWigIntervals([feature(20, 30, 4), feature(0, 10, 2)], 2),
    [
      { chrom: "chr1", start: 0, end: 10, score: 1 },
      { chrom: "chr1", start: 20, end: 30, score: 2 },
    ],
  );
});

test("meanBigWigIntervals keeps measured zero scores", () => {
  assert.deepEqual(
    meanBigWigIntervals([feature(0, 10, 0), feature(10, 20, 3)], 2),
    [
      { chrom: "chr1", start: 0, end: 10, score: 0 },
      { chrom: "chr1", start: 10, end: 20, score: 1.5 },
    ],
  );
  assert.deepEqual(meanBigWigIntervals([feature(0, 10, 0)], 2), [
    { chrom: "chr1", start: 0, end: 10, score: 0 },
  ]);
});

test("meanBigWigIntervals handles an empty window", () => {
  assert.deepEqual(meanBigWigIntervals([], 2), []);
});

test("meanBigWigIntervals handles three partially overlapping replicates", () => {
  assert.deepEqual(
    meanBigWigIntervals(
      [feature(0, 5, 3), feature(5, 10, 0), feature(10, 15, 9)],
      3,
    ),
    [
      { chrom: "chr1", start: 0, end: 5, score: 1 },
      { chrom: "chr1", start: 5, end: 10, score: 0 },
      { chrom: "chr1", start: 10, end: 15, score: 3 },
    ],
  );
});

test("meanBigWigIntervals does not reorder or mutate its input features", () => {
  const input = [feature(20, 30, 4), feature(0, 10, 2)];
  const before = structuredClone(input);
  meanBigWigIntervals(input, 2);
  assert.deepEqual(input, before);
});

test("a failed BigWig block gets one fresh reader, reused on later windows", async () => {
  const calls = [];
  const handle = await recoverableHandle(async reload => {
    calls.push(reload);
    return { bbi: { async getFeaturesMulti() {
      if (!reload) throw new RangeError("Offset is outside the bounds of the DataView");
      return [[feature(0, 3, 5)]];
    } } };
  });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await handle.bbi.getFeaturesMulti([], {}), [[feature(0, 3, 5)]]);
  }
  assert.deepEqual(calls, [false, true]);
});

test("persistent DataView failures stop after the second header read", async () => {
  let attempts = 0;
  await assert.rejects(recoverableHandle(async () => {
    attempts++;
    throw new RangeError("Invalid DataView length");
  }), RangeError);
  assert.equal(attempts, 2);
});

test("unrelated errors and cancelled windows do not reopen the file", async () => {
  let attempts = 0;
  const handle = await recoverableHandle(async () => {
    attempts++;
    return { bbi: { async getFeaturesMulti(_, { signal }) {
      throw new RangeError(signal ? "Invalid DataView length" : "Invalid coordinate");
    } } };
  });
  await assert.rejects(handle.bbi.getFeaturesMulti([], {}), /Invalid coordinate/);
  await assert.rejects(handle.bbi.getFeaturesMulti([], { signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(attempts, 1);
});
