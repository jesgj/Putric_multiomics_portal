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
