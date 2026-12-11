import assert from "node:assert/strict";
import { test } from "node:test";
import { meanBigWigIntervals } from "../web/src/mean-bigwig.js";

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
