import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LocusParseError,
  contigForDomain,
  formatDomain,
  formatLocus,
  parseLocus,
} from "../web/src/genome-navigation.js";

const chromSizes = {
  order: ["chr1", "chr2"],
  sizes: new Map([
    ["chr1", 1_000_000],
    ["chr2", 2_000_000],
  ]),
};

const wholeGenome = {
  chrom: "",
  start: 0,
  end: 0,
  wholeGenome: true,
  wholeChromosome: false,
  point: false,
};

test("parseLocus recognizes the whole genome and whole contigs", () => {
  assert.deepEqual(parseLocus("*", chromSizes), wholeGenome);
  assert.deepEqual(parseLocus("  GENOME  ", chromSizes), wholeGenome);
  assert.deepEqual(parseLocus("chr1", chromSizes), {
    chrom: "chr1",
    start: 0,
    end: 1_000_000,
    wholeGenome: false,
    wholeChromosome: true,
    point: false,
  });
  assert.deepEqual(parseLocus("chr2", chromSizes), {
    chrom: "chr2",
    start: 0,
    end: 2_000_000,
    wholeGenome: false,
    wholeChromosome: true,
    point: false,
  });
});

test("parseLocus expands a single 1-based point into a bounded window", () => {
  const point = parseLocus("chr1:101", chromSizes);
  assert.equal(point.chrom, "chr1");
  assert.equal(point.point, true);
  assert.equal(point.wholeGenome, false);
  assert.equal(point.wholeChromosome, false);
  assert.ok(point.start <= 100 && point.end > 100);
  assert.ok(point.start >= 0 && point.end <= 1_000_000);

  const firstBase = parseLocus("chr1:1", chromSizes);
  assert.equal(firstBase.start, 0);
  assert.ok(firstBase.end > 0 && firstBase.end <= 1_000_000);

  const lastBase = parseLocus("chr2:2,000,000", chromSizes);
  assert.equal(lastBase.end, 2_000_000);
  assert.ok(lastBase.start < 1_999_999);
});

test("parseLocus converts 1-based inclusive intervals to 0-based half-open", () => {
  assert.deepEqual(parseLocus("chr1:101-200", chromSizes), {
    chrom: "chr1",
    start: 100,
    end: 200,
    wholeGenome: false,
    wholeChromosome: false,
    point: false,
  });
  assert.deepEqual(parseLocus("chr2:1-2,000,000", chromSizes), {
    chrom: "chr2",
    start: 0,
    end: 2_000_000,
    wholeGenome: false,
    wholeChromosome: false,
    point: false,
  });
  // A single-base interval must remain a point: [1000, 1001) is base 1001.
  assert.deepEqual(parseLocus("chr1:1001-1001", chromSizes), {
    chrom: "chr1",
    start: 1000,
    end: 1001,
    wholeGenome: false,
    wholeChromosome: false,
    point: false,
  });
});

test("parseLocus accepts comma-grouped coordinates", () => {
  assert.deepEqual(parseLocus("chr1:1,001-2,000", chromSizes), {
    chrom: "chr1",
    start: 1000,
    end: 2000,
    wholeGenome: false,
    wholeChromosome: false,
    point: false,
  });
  assert.deepEqual(parseLocus("chr1:1,000,000", chromSizes), {
    chrom: "chr1",
    start: 999_919,
    end: 1_000_000,
    wholeGenome: false,
    wholeChromosome: false,
    point: true,
  });
});

test("parseLocus supports explicitly ordered cross-contig loci", () => {
  const locus = parseLocus("chr1:500-chr2:700", chromSizes);
  assert.equal(locus.chrom, "chr1");
  assert.equal(locus.endChrom, "chr2");
  assert.equal(locus.start, 499);
  assert.equal(locus.wholeGenome, false);
  assert.equal(locus.wholeChromosome, false);
  assert.ok(locus.end > 699 && locus.end <= 2_000_000);

  // The same-contig cross syntax is normalized to a normal interval.
  assert.deepEqual(parseLocus("chr1:500-chr1:700", chromSizes), {
    chrom: "chr1",
    start: 499,
    end: 700,
    wholeGenome: false,
    wholeChromosome: false,
    point: false,
  });
});

test("parseLocus rejects invalid bounds and malformed loci", () => {
  for (const [value, pattern] of [
    ["", /Enter a locus/],
    ["   ", /Enter a locus/],
    ["chr1:0-10", /1-based/],
    ["chr1:20-10", /end must not precede/],
    ["chr1:200-chr1:100", /end must not precede/],
    ["chr1:1-1000001", /outside the contig/],
    ["chr1:1,00-200", /Use a contig/],
    ["chr1:1.5-2", /Use a contig/],
    ["chr1:-1", /Use a contig/],
    ["chr1:1-", /Use a contig/],
    ["chr1:1-chrX:10", /Unknown contig/],
    ["chr1:1-chr2:2000001", /outside the contig/],
  ]) {
    assert.throws(
      () => parseLocus(value, chromSizes),
      LocusParseError,
      `expected ${JSON.stringify(value)} to be rejected`,
    );
    assert.throws(() => parseLocus(value, chromSizes), pattern);
  }
});

test("parseLocus rejects unknown and reversed contigs", () => {
  assert.throws(
    () => parseLocus("chrX:1-10", chromSizes),
    (error) =>
      error instanceof LocusParseError && /Unknown contig "chrX"/.test(error.message),
  );
  assert.throws(
    () => parseLocus("chr2:1-chr1:10", chromSizes),
    (error) =>
      error instanceof LocusParseError && /end must not precede/.test(error.message),
  );
});

test("formatDomain formats 0-based inclusive domains for display", () => {
  assert.equal(
    formatDomain(
      [
        { chrom: "chr1", pos: 0 },
        { chrom: "chr1", pos: 999_999 },
      ],
      chromSizes,
    ),
    "chr1",
  );
  assert.equal(
    formatDomain(
      [
        { chrom: "chr1", pos: 99 },
        { chrom: "chr1", pos: 199 },
      ],
      chromSizes,
    ),
    "chr1:100-200",
  );
  assert.equal(
    formatDomain(
      [
        { chrom: "chr1", pos: 0 },
        { chrom: "chr2", pos: 99 },
      ],
      chromSizes,
    ),
    "chr1:1-chr2:100",
  );
  assert.equal(
    formatDomain(
      [
        { chrom: "chr1", pos: 0 },
        { chrom: "chr2", pos: 1_999_999 },
      ],
      chromSizes,
    ),
    "chr1:1-chr2:2000000",
  );
  assert.equal(
    formatDomain(
      [
        { chrom: "chr1", pos: 0 },
        { chrom: "chr1", pos: 499_999 },
      ],
      chromSizes,
    ),
    "chr1:1-500000",
  );
});

test("formatDomain handles incomplete domains and missing positions", () => {
  assert.equal(formatDomain(undefined, chromSizes), "");
  assert.equal(formatDomain([], chromSizes), "");
  assert.equal(formatDomain([{ chrom: "chr1" }], chromSizes), "");
  assert.equal(formatDomain([{}, { chrom: "chr1", pos: 10 }], chromSizes), "");
  assert.equal(
    formatDomain([{ chrom: "chr1" }, { chrom: "chr1" }], chromSizes),
    "chr1",
  );
  assert.equal(
    formatDomain([{ chrom: "chr1" }, { chrom: "chr1", pos: 0 }], chromSizes),
    "chr1:1-1",
  );
});

test("contigForDomain selects whole genome, single contigs, and mixed spans", () => {
  assert.equal(
    contigForDomain(
      [
        { chrom: "chr1", pos: 0 },
        { chrom: "chr2", pos: 1_999_999 },
      ],
      chromSizes,
    ),
    "*",
  );
  assert.equal(
    contigForDomain(
      [
        { chrom: "chr1", pos: 0 },
        { chrom: "chr1", pos: 999_999 },
      ],
      chromSizes,
    ),
    "chr1",
  );
  assert.equal(
    contigForDomain(
      [
        { chrom: "chr2", pos: 100 },
        { chrom: "chr2", pos: 200 },
      ],
      chromSizes,
    ),
    "chr2",
  );
  assert.equal(
    contigForDomain(
      [
        { chrom: "chr1", pos: 100 },
        { chrom: "chr2", pos: 200 },
      ],
      chromSizes,
    ),
    "",
  );
  // A full-genome span whose end is not the last base is not whole genome.
  assert.equal(
    contigForDomain(
      [
        { chrom: "chr1", pos: 0 },
        { chrom: "chr2", pos: 1_999_998 },
      ],
      chromSizes,
    ),
    "",
  );
  assert.equal(contigForDomain(undefined, chromSizes), "");
  assert.equal(contigForDomain([{ chrom: "chr1" }], chromSizes), "");
});

test("formatLocus round-trips parsed loci", () => {
  assert.equal(formatLocus(parseLocus("*", chromSizes)), "*");
  assert.equal(formatLocus(parseLocus("chr1", chromSizes)), "chr1");
  assert.equal(formatLocus(parseLocus("chr1:101-200", chromSizes)), "chr1:101-200");
});
