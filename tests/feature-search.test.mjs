import assert from "node:assert/strict";
import { test } from "node:test";
import { formatFeatureLocation, searchFeatures } from "../web/src/feature-search.js";

const features = [
  { id: "abc", name: "first", type: "gene", chrom: "chr1", start: 10, end: 20 },
  { id: "other", name: "abc", type: "gene", chrom: "chr1", start: 20, end: 30 },
  { id: "abcdef", name: "third", type: "gene", chrom: "chr1", start: 30, end: 40 },
  { id: "fourth", name: "abc name", type: "gene", chrom: "chr1", start: 40, end: 50 },
  { id: "xxabcxx", name: "fifth", type: "gene", chrom: "chr1", start: 50, end: 60 },
  { id: "sixth", name: "xx abc xx", type: "gene", chrom: "chr1", start: 60, end: 70 },
  { id: "unrelated", name: "unrelated", type: "gene", chrom: "chr1", start: 70, end: 80 },
];

const ids = (results) => results.map(({ id }) => id);

test("searchFeatures ranks exact, prefix, and substring matches", () => {
  assert.deepEqual(ids(searchFeatures(features, "abc")), [
    "abc",
    "other",
    "abcdef",
    "fourth",
    "xxabcxx",
    "sixth",
  ]);
  assert.deepEqual(ids(searchFeatures(features, "abcdef")), ["abcdef"]);
  assert.deepEqual(ids(searchFeatures(features, "abc name")), ["fourth"]);
  assert.deepEqual(searchFeatures(features, "no-such-feature"), []);
});

test("searchFeatures matches identifiers, names, types, and contigs case-insensitively", () => {
  assert.deepEqual(ids(searchFeatures(features, "ABC")), ids(searchFeatures(features, "abc")));
  assert.deepEqual(ids(searchFeatures(features, "AbCdEf")), ["abcdef"]);
  assert.deepEqual(ids(searchFeatures(features, "  abc  ")), ids(searchFeatures(features, "abc")));

  const typed = [
    { id: "enh1", name: "enhancer one", type: "enhancer", chrom: "chr1", start: 1, end: 2 },
    { id: "gene1", name: "gene one", type: "gene", chrom: "chr2", start: 3, end: 4 },
  ];
  assert.deepEqual(ids(searchFeatures(typed, "ENHANCER")), ["enh1"]);
  assert.deepEqual(ids(searchFeatures(typed, "chr2")), ["gene1"]);
});

test("searchFeatures bounds the number of returned matches", () => {
  const many = Array.from({ length: 25 }, (_, index) => ({
    id: `feature_${String(index).padStart(2, "0")}`,
    name: `Feature ${index}`,
    type: "gene",
    chrom: "chr1",
    start: index * 10,
    end: index * 10 + 5,
  }));
  assert.equal(searchFeatures(many, "feature").length, 8);
  assert.equal(searchFeatures(many, "feature", 3).length, 3);
  assert.equal(searchFeatures(many, "feature", 100).length, 25);
  assert.deepEqual(searchFeatures(many, "feature", 0), []);
  assert.deepEqual(searchFeatures(many, ""), []);
  assert.deepEqual(searchFeatures(many, "   "), []);
});

test("searchFeatures does not mutate its input or matched features", () => {
  const input = structuredClone(features);
  const before = structuredClone(input);
  const results = searchFeatures(input, "abc", 3);
  assert.deepEqual(input, before);
  assert.notEqual(results, input);
  assert.deepEqual(formatFeatureLocation(results[0]), "chr1:11-20");
});

test("searchFeatures sorts ties deterministically by contig, start, and id", () => {
  const tied = [
    { id: "b", name: "match", type: "gene", chrom: "chr2", start: 5, end: 6 },
    { id: "a", name: "match", type: "gene", chrom: "chr1", start: 50, end: 51 },
    { id: "c", name: "match", type: "gene", chrom: "chr1", start: 5, end: 6 },
    { id: "d", name: "match", type: "gene", chrom: "chr10", start: 5, end: 6 },
  ];
  assert.deepEqual(ids(searchFeatures(tied, "match")), ["c", "a", "b", "d"]);
});
