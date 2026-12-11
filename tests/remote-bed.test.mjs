import assert from "node:assert/strict";
import { test } from "node:test";
import { bedByteRanges, parseBed, readIndexedBed } from "../web/src/remote-bed.js";
import { studyGenomeSpec } from "../web/src/study-genome.js";

test("the optional annotation tracks use Zenodo and keep defaults unchanged", () => {
  const assetUrl = (file) => `/genome/${file}`;
  const defaults = studyGenomeSpec(assetUrl, false);
  assert.ok(!defaults.vconcat.some(({ name }) => name.startsWith("annotation_")));
  const selected = studyGenomeSpec(assetUrl, true, false, [], { selectedAnnotations: ["promoters", "distal", "repeats"] });
  const tracks = selected.vconcat.filter(({ name }) => name.startsWith("annotation_"));
  assert.equal(tracks.length, 3);
  assert.ok(tracks.every(({ data }) => data.lazy.url.startsWith("https://zenodo.org/api/records/25089258/files/")));
  assert.equal(tracks[2].data.lazy.indexUrl, "/genome/annotation-index/repeatmasker.json");
});

test("bedByteRanges merges nearby blocks and keeps distant blocks separate", () => {
  const index = {
    size: 70_200,
    contigs: {
      chr1: [
        [0, 10, 0, 100],
        [10, 20, 100, 200],
        [20, 30, 70_000, 70_100],
        [30, 40, 70_100, 70_200],
      ],
    },
  };

  assert.deepEqual(
    bedByteRanges(index, [
      { chrom: "chr1", startPos: 0, endPos: 1 },
      { chrom: "chr1", startPos: 20, endPos: 21 },
    ]),
    [
      [0, 100],
      [70_000, 70_100],
    ],
  );

  assert.deepEqual(
    bedByteRanges(index, [
      { chrom: "chr1", startPos: 5, endPos: 6 },
      { chrom: "chr1", startPos: 15, endPos: 16 },
    ]),
    [[0, 200]],
  );
});

test("bedByteRanges ignores unknown contigs and empty intervals", () => {
  const index = { size: 100, contigs: { chr1: [[0, 10, 0, 50]] } };
  assert.deepEqual(
    bedByteRanges(index, [
      { chrom: "chrX", startPos: 0, endPos: 10 },
      { chrom: "chr1", startPos: 10, endPos: 10 },
      { chrom: "chr1", startPos: 20, endPos: 10 },
    ]),
    [],
  );
  assert.deepEqual(bedByteRanges({ size: 0, contigs: {} }, []), []);
});

test("parseBed skips comments and preserves optional Kimura values", () => {
  const text = [
    "# header",
    "",
    "track name=repeats",
    "browser position chr1:1-10",
    "chr1\t1\t5",
    "chr1\t5\t9\trepeat\t1.5",
    "chr1\t10\t20\tzero\t0",
    "chr1\t20\t30\tnan\tNaN",
  ].join("\n");
  assert.deepEqual(parseBed(text), [
    { chrom: "chr1", chromStart: 1, chromEnd: 5, name: "" },
    { chrom: "chr1", chromStart: 5, chromEnd: 9, name: "repeat", kimura: 1.5 },
    { chrom: "chr1", chromStart: 10, chromEnd: 20, name: "zero", kimura: 0 },
    { chrom: "chr1", chromStart: 20, chromEnd: 30, name: "nan" },
  ]);
});

test("parseBed rejects malformed intervals", () => {
  for (const line of [
    "chr1\t1\t1",
    "chr1\t5\t4",
    "chr1\t-1\t4",
    "chr1\t1.5\t4",
    "chr1\tone\t4",
  ]) {
    assert.throws(() => parseBed(line), /Invalid BED interval/);
  }
});

test("readIndexedBed returns no rows without fetching when no block overlaps", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("fetch must not be called");
  });
  const index = { size: 100, contigs: { chr1: [[100, 200, 0, 100]] } };
  const rows = await readIndexedBed(
    "https://zenodo.org/test.bed",
    index,
    [{ chrom: "chr1", startPos: 0, endPos: 50 }],
    new AbortController().signal,
  );
  assert.deepEqual(rows, []);
  assert.equal(fetch.mock.callCount(), 0);
});

test("indexed BED reads retain long overlapping repeats and their Kimura value", async (t) => {
  const lines = ["scaffold_1\t2\t100\tlong repeat\t12.4\n", "scaffold_1\t55\t56\tshort repeat\t2\n"];
  const text = lines.join("");
  const index = { size: text.length, contigs: { scaffold_1: [[2, 100, 0, lines[0].length], [55, 100, lines[0].length, text.length]] } };
  const domain = [{ chrom: "scaffold_1", startPos: 72, endPos: 75 }];
  assert.deepEqual(bedByteRanges(index, domain), [[0, text.length]]);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.headers.Range, `bytes=0-${text.length - 1}`);
    return new Response(text, { status: 206 });
  });
  const rows = await readIndexedBed("https://zenodo.org/test.bed", index, domain, new AbortController().signal);
  assert.deepEqual(rows.flat(), parseBed(lines[0]));
  assert.equal(rows[0][0].kimura, 12.4);
});
