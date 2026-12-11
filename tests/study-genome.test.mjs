import assert from "node:assert/strict";
import { test } from "node:test";
import {
  atacConditions,
  rnaStructures,
  studyGenomeSpec,
  studySamples,
  wgbsConditions,
  wgbsSamples,
} from "../web/src/study-genome.js";

function visit(value, callback) {
  if (!value || typeof value !== "object") return;
  callback(value);
  for (const child of Object.values(value)) {
    if (Array.isArray(child)) {
      for (const item of child) visit(item, callback);
    } else {
      visit(child, callback);
    }
  }
}

function namedObjects(spec, predicate) {
  const found = [];
  visit(spec, (value) => {
    if (predicate(value)) found.push(value);
  });
  return found;
}

function tracksNamed(spec, prefix) {
  return namedObjects(spec, (value) => typeof value.name === "string" && value.name.startsWith(prefix));
}

function rnaGroup(spec) {
  return namedObjects(
    spec,
    (value) => value.name === "rna" && Array.isArray(value.vconcat),
  )[0];
}

function rnaUrls(track) {
  const url = track.data?.lazy?.url;
  return Array.isArray(url) ? url : [url];
}

const expectedRnaFiles = (structures) =>
  structures.flatMap((structure) =>
    [1, 2].flatMap((replicate) =>
      ["fwd", "rev"].map((strand) => `RNAseq_${structure}_${replicate}.${strand}.bw`),
    ),
  );

test("mean RNA-seq tracks live in a named rna group with a shared y scale", () => {
  const requested = [];
  const assetUrl = (path) => {
    requested.push(path);
    return `https://assets.test/${path}`;
  };

  const spec = studyGenomeSpec(assetUrl, false, false, ["DGZ", "PN"]);
  const group = rnaGroup(spec);
  assert.ok(group, "expected a top-level RNA track group named rna");
  assert.equal(group.resolve?.scale?.y, "shared");

  const tracks = tracksNamed(group, "rna_");
  assert.equal(tracks.length, 4);
  for (const track of tracks) {
    assert.equal(track.data.lazy.type, "rnaBigWig");
    assert.equal(track.data.lazy.mean, true);
    assert.equal(rnaUrls(track).length, 2);
  }

  const expected = expectedRnaFiles(["DGZ", "PN"]);
  assert.deepEqual(
    new Set(tracks.flatMap(rnaUrls)),
    new Set(expected.map(assetUrl)),
  );
  for (const file of expected) assert.ok(requested.includes(file));
});

test("replicate RNA-seq tracks stay in the rna group and use one file each", () => {
  const assetUrl = (path) => `https://assets.test/${path}`;
  const spec = studyGenomeSpec(assetUrl, true, false, ["DGZ"]);
  const group = rnaGroup(spec);
  assert.ok(group, "expected a top-level RNA track group named rna");
  assert.equal(group.resolve?.scale?.y, "shared");

  const tracks = tracksNamed(group, "rna_");
  assert.equal(tracks.length, 4);
  assert.deepEqual(
    tracks.map(({ name }) => name).sort(),
    [
      "rna_DGZ_fwd_1",
      "rna_DGZ_fwd_2",
      "rna_DGZ_rev_1",
      "rna_DGZ_rev_2",
    ],
  );
  for (const track of tracks) {
    assert.equal(track.data.lazy.mean, false);
    assert.equal(typeof track.data.lazy.url, "string");
  }
  assert.deepEqual(
    new Set(tracks.flatMap(rnaUrls)),
    new Set(expectedRnaFiles(["DGZ"]).map(assetUrl)),
  );
});

test("ATAC condition and replicate track counts follow the replicates flag", () => {
  const assetUrl = (path) => path;

  const conditions = studyGenomeSpec(assetUrl, false, false, []);
  assert.deepEqual(
    tracksNamed(conditions, "signal_").map(({ name }) => name).sort(),
    atacConditions.map((condition) => `signal_${condition}`).sort(),
  );
  assert.deepEqual(
    tracksNamed(conditions, "peaks_").map(({ name }) => name).sort(),
    atacConditions.map((condition) => `peaks_${condition}`).sort(),
  );
  assert.equal(tracksNamed(conditions, "wgbs_").length, wgbsConditions.length);

  const replicates = studyGenomeSpec(assetUrl, true, false, []);
  assert.deepEqual(
    tracksNamed(replicates, "signal_").map(({ name }) => name).sort(),
    studySamples.map((sample) => `signal_${sample}`).sort(),
  );
  assert.deepEqual(
    tracksNamed(replicates, "peaks_").map(({ name }) => name).sort(),
    studySamples.map((sample) => `peaks_${sample}`).sort(),
  );
  assert.deepEqual(
    tracksNamed(replicates, "wgbs_").map(({ name }) => name).sort(),
    wgbsSamples.map((sample) => `wgbs_${sample}`).sort(),
  );
});

test("ATAC and WGBS flags remove their track groups and tracks", () => {
  const assetUrl = (path) => path;

  const neither = studyGenomeSpec(assetUrl, false, false, [], {
    atac: false,
    wgbs: false,
  });
  assert.equal(tracksNamed(neither, "signal_").length, 0);
  assert.equal(tracksNamed(neither, "peaks_").length, 0);
  assert.equal(tracksNamed(neither, "wgbs_").length, 0);
  assert.ok(tracksNamed(neither, "gene-models").length > 0);

  const wgbsOnly = studyGenomeSpec(assetUrl, false, false, [], {
    atac: false,
    wgbs: true,
  });
  assert.equal(tracksNamed(wgbsOnly, "signal_").length, 0);
  assert.equal(tracksNamed(wgbsOnly, "peaks_").length, 0);
  assert.deepEqual(
    tracksNamed(wgbsOnly, "wgbs_").map(({ name }) => name).sort(),
    wgbsConditions.map((condition) => `wgbs_${condition}`).sort(),
  );

  const atacOnly = studyGenomeSpec(assetUrl, false, false, [], {
    atac: true,
    wgbs: false,
  });
  assert.equal(tracksNamed(atacOnly, "signal_").length, atacConditions.length);
  assert.equal(tracksNamed(atacOnly, "peaks_").length, atacConditions.length);
  assert.equal(tracksNamed(atacOnly, "wgbs_").length, 0);
});

test("RNA selection is limited to the requested structures", () => {
  const assetUrl = (path) => path;
  const spec = studyGenomeSpec(assetUrl, false, false, ["GZ"]);
  const group = rnaGroup(spec);
  assert.ok(group);
  assert.deepEqual(
    tracksNamed(group, "rna_").map(({ name }) => name).sort(),
    ["rna_GZ_fwd", "rna_GZ_rev"],
  );

  const none = studyGenomeSpec(assetUrl, false, false, []);
  assert.equal(rnaGroup(none), undefined);
  assert.equal(tracksNamed(none, "rna_").length, 0);

  const all = studyGenomeSpec(assetUrl, false, false, [...rnaStructures]);
  assert.ok(rnaGroup(all));
  assert.equal(tracksNamed(all, "rna_").length, rnaStructures.length * 2);
});
