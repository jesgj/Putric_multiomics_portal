import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { bioStudiesAtacUrl, studySamples } from "./src/study-genome.js";

const cwd = fileURLToPath(new URL(".", import.meta.url));
const env = { ...process.env, ...loadEnv("study", cwd, "VITE_") };
if (env.VITE_ATAC_BASE_URL && !/^https:\/\//.test(env.VITE_ATAC_BASE_URL)) {
  throw new Error("VITE_ATAC_BASE_URL must be an HTTPS directory URL.");
}
if (env.VITE_RNA_BASE_URL && !/^https:\/\//.test(env.VITE_RNA_BASE_URL)) {
  throw new Error("VITE_RNA_BASE_URL must be an HTTPS directory URL.");
}
if (env.VITE_WGBS_BASE_URL && !/^https:\/\//.test(env.VITE_WGBS_BASE_URL)) {
  throw new Error("VITE_WGBS_BASE_URL must be an HTTPS directory URL.");
}
const preparationEnv = { ...env, VITE_ATAC_BASE_URL: env.VITE_ATAC_BASE_URL || bioStudiesAtacUrl };
const haveLocalPeaks = studySamples.every((sample) =>
  existsSync(new URL(`../.tools/reviewer/downloads/E-MTAB-17264/ATAC_${sample}.narrowPeak`, import.meta.url))
);

function run(command, args, commandEnv = env) {
  const result = spawnSync(command, args, { cwd, env: commandEnv, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// The 20 RNA-seq BigWigs are checked in and bundled with Pages. Verify them
// against the published checksums before Vite copies them into dist/.
for (const [script, ...args] of [
  ["prepare_rnaseq.py", "--local-only"],
  ["prepare_genome_browser.py", "--zenodo", ...(haveLocalPeaks ? [] : ["--download-peaks"])],
  ["prepare_condition_tracks.py", "--atac-only"],
]) {
  run("pixi", ["run", "--manifest-path", "../pixi.toml", "python", `../scripts/${script}`, ...args], preparationEnv);
}
run(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--mode", "study", ...process.argv.slice(2)]);
