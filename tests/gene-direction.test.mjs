import assert from "node:assert/strict";
import { test } from "node:test";
import { studyGenomeSpec } from "../web/src/study-genome.js";

test("Dec23 gene arrows use an explicit strand-to-direction scale", () => {
  for (const replicates of [false, true]) {
    const spec = studyGenomeSpec((path) => path, replicates);
    const genes = spec.vconcat.find(({ name }) => name === "gene-models");
    const arrows = genes.layer.find(({ name }) => name === "gene-directions");

    assert.equal(arrows.encoding.x.pos, "chromStart");
    assert.equal(arrows.encoding.x2.pos, "chromEnd");
    assert.deepEqual(arrows.encoding.direction, {
      field: "strand",
      type: "nominal",
      scale: { type: "ordinal", domain: ["+", "-"], range: ["forward", "reverse"] },
    });
  }
});
