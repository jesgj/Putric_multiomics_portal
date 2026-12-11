import assert from "node:assert/strict";
import { test } from "node:test";
import { meanSharedCpGs } from "../web/src/wgbs-bedgraph.js";

const cpg = (start, end, methylated, unmethylated, chrom = "chr1") => ({
  chrom,
  start,
  end,
  methylated,
  unmethylated,
});

test("meanSharedCpGs requires identical start and end coordinates", () => {
  const first = [cpg(10, 12, 1, 1), cpg(30, 31, 2, 0)];
  const second = [cpg(10, 12, 3, 1), cpg(30, 32, 2, 2)];

  assert.deepEqual(meanSharedCpGs(first, second), [
    { chrom: "chr1", start: 10, end: 12, cpgCount: 1, score: 0.625 },
  ]);
});

test("meanSharedCpGs averages fractions from both replicate depths", () => {
  const first = [cpg(0, 1, 0, 10)];
  const second = [cpg(0, 1, 10, 0)];

  assert.deepEqual(meanSharedCpGs(first, second), [
    { chrom: "chr1", start: 0, end: 1, cpgCount: 1, score: 0.5 },
  ]);
});

test("meanSharedCpGs keeps measured zero methylation", () => {
  const first = [cpg(5, 6, 0, 4)];
  const second = [cpg(5, 6, 0, 5)];

  assert.deepEqual(meanSharedCpGs(first, second), [
    { chrom: "chr1", start: 5, end: 6, cpgCount: 1, score: 0 },
  ]);
});

test("meanSharedCpGs skips coordinates with zero depth in either replicate", () => {
  const first = [cpg(0, 1, 0, 0), cpg(10, 11, 3, 1), cpg(20, 21, 1, 1)];
  const second = [cpg(0, 1, 2, 2), cpg(10, 11, 0, 0), cpg(20, 21, 1, 1)];

  assert.deepEqual(meanSharedCpGs(first, second), [
    { chrom: "chr1", start: 20, end: 21, cpgCount: 1, score: 0.5 },
  ]);
});

test("meanSharedCpGs merges sorted inputs without reordering positions", () => {
  const first = [
    cpg(10, 12, 1, 1),
    cpg(50_000, 50_002, 2, 0),
    cpg(1_500_000, 1_500_001, 0, 8),
  ];
  const second = [
    cpg(10, 12, 1, 3),
    cpg(50_000, 50_002, 0, 4),
    cpg(1_500_000, 1_500_001, 7, 1),
  ];

  assert.deepEqual(meanSharedCpGs(first, second), [
    { chrom: "chr1", start: 10, end: 12, cpgCount: 1, score: 0.375 },
    { chrom: "chr1", start: 50_000, end: 50_002, cpgCount: 1, score: 0.5 },
    { chrom: "chr1", start: 1_500_000, end: 1_500_001, cpgCount: 1, score: 0.4375 },
  ]);
});

test("meanSharedCpGs handles coordinate and depth ties deterministically", () => {
  const first = [
    cpg(10, 11, 1, 1, "chr1"),
    cpg(10, 12, 1, 1, "chr1"),
    cpg(10, 12, 3, 0, "chr1"),
  ];
  const second = [
    cpg(10, 11, 2, 0, "chr1"),
    cpg(10, 12, 0, 3, "chr1"),
    cpg(10, 12, 1, 1, "chr1"),
  ];

  assert.deepEqual(meanSharedCpGs(first, second), [
    { chrom: "chr1", start: 10, end: 11, cpgCount: 1, score: 0.75 },
    { chrom: "chr1", start: 10, end: 12, cpgCount: 1, score: 0.25 },
    { chrom: "chr1", start: 10, end: 12, cpgCount: 1, score: 0.75 },
  ]);
});

test("meanSharedCpGs is empty when either replicate has no CpGs", () => {
  assert.deepEqual(meanSharedCpGs([], [cpg(1, 2, 1, 1)]), []);
  assert.deepEqual(meanSharedCpGs([cpg(1, 2, 1, 1)], []), []);
  assert.deepEqual(meanSharedCpGs([], []), []);
});

test("meanSharedCpGs does not mutate its inputs", () => {
  const first = [cpg(10, 12, 1, 1)];
  const second = [cpg(10, 12, 3, 1)];
  const before = structuredClone([first, second]);

  meanSharedCpGs(first, second);
  assert.deepEqual([first, second], before);
});
