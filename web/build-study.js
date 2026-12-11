import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

const cwd = fileURLToPath(new URL(".", import.meta.url));
const env = { ...process.env, ...loadEnv("study", cwd, "VITE_") };

function run(command, args) {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

for (const [script, ...args] of [
  ...(env.VITE_RNASEQ_BASE_URL ? [] : [["prepare_rnaseq.py"]]),
  ["prepare_genome_browser.py", "--zenodo", "--download-peaks"],
  ["prepare_wgbs.py"],
  ["prepare_condition_tracks.py"],
]) {
  run("pixi", ["run", "--manifest-path", "../pixi.toml", "python", `../scripts/${script}`, ...args]);
}
run(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--mode", "study", ...process.argv.slice(2)]);
