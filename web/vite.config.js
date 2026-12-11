import { existsSync } from "node:fs";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, normalizePath, searchForWorkspaceRoot } from "vite";
import { atacConditions, rnaFiles, studySamples, wgbsConditions, wgbsSamples } from "./src/study-genome.js";

const entry = (path) => fileURLToPath(new URL(path, import.meta.url));
const hicFile = entry("../.tools/reviewer/downloads/E-MTAB-17439/HiC_GD.hic");

const genomeDir = entry("../.tools/genome-browser/");
const atacDir = entry("../.tools/reviewer/downloads/E-MTAB-17264/");
const rnaDir = entry("../data/rnaseq/");
const zenodoCache = entry("../.tools/zenodo/25089258/");
const wgbsFiles = [
  ...wgbsSamples.map((sample) => `WGBS_${sample}_CpG.bw`),
  ...wgbsConditions.map((condition) => `WGBS_${condition}_mean_CpG.bw`),
];
const genomeFiles = new Map([
  ...["reference.fa", "reference.fa.fai", "chrom.sizes", "features.json", "genes.bb", "exons.bb"]
    .map((name) => [name, genomeDir + name]),
  ...studySamples.flatMap((sample) => [
    [`ATAC_${sample}.bb`, `${genomeDir}ATAC_${sample}.bb`],
    [`ATAC_${sample}.bw`, `${atacDir}ATAC_${sample}.bw`],
  ]),
  ...atacConditions.flatMap((condition) => [
    `ATAC_${condition}_mean.bw`,
    `ATAC_${condition}_shared.bb`,
  ]).map((name) => [name, genomeDir + name]),
  ...wgbsFiles.map((name) => [name, genomeDir + name]),
  ...rnaFiles.map((name) => {
    const trackedFile = rnaDir + name;
    return [name, existsSync(trackedFile) ? trackedFile : zenodoCache + name];
  }),
]);

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, entry("."), "VITE_");
  const fastaUrl = env.VITE_REFERENCE_FASTA_URL;
  const wgbsUrl = env.VITE_WGBS_BASE_URL;
  const rnaUrl = env.VITE_RNASEQ_BASE_URL;
  const studyFiles = [...genomeFiles].filter(([name]) =>
    name !== "reference.fa" && !(wgbsUrl && wgbsFiles.includes(name)) && !(rnaUrl && rnaFiles.includes(name))
  );
  return {
    define: {
      __LOCAL_GENOME_ASSETS__: JSON.stringify({
        fasta: existsSync(genomeFiles.get("reference.fa")),
        atac: [...genomeFiles].filter(([name]) => name.startsWith("ATAC_")).every(([, path]) => existsSync(path)),
        wgbs: wgbsFiles.every((name) => existsSync(genomeFiles.get(name))),
      }),
    },
    server: {
      fs: {
        allow: [searchForWorkspaceRoot(entry(".")), hicFile, ...genomeFiles.values()],
      },
    },
    plugins: [{
      name: "bundle-study-genome",
      apply: "build",
      async buildStart() {
        if (mode !== "study") return;
        if (fastaUrl && !/^https:\/\//.test(fastaUrl)) {
          throw new Error("VITE_REFERENCE_FASTA_URL must be an HTTPS URL.");
        }
        if (wgbsUrl && !/^https:\/\//.test(wgbsUrl)) {
          throw new Error("VITE_WGBS_BASE_URL must be an HTTPS directory URL.");
        }
        if (rnaUrl && !/^https:\/\//.test(rnaUrl)) {
          throw new Error("VITE_RNASEQ_BASE_URL must be an HTTPS directory URL.");
        }
        for (const [name, path] of studyFiles) {
          const file = await stat(path).catch(() => undefined);
          if (!file?.isFile() || !file.size) throw new Error(`Missing study asset: ${name}`);
        }
      },
      async writeBundle(options) {
        if (mode !== "study") return;
        const directory = resolve(options.dir, "genome");
        await mkdir(directory, { recursive: true });
        await Promise.all(studyFiles.map(([name, path]) => copyFile(path, resolve(directory, name))));
      },
    }, {
      name: "local-study-assets",
      configureServer(server) {
        const { base } = server.config;
        server.middlewares.use((request, _response, next) => {
          const path = request.url?.split("?")[0];
          if (path === `${base}__local/HiC_GD.hic`) {
            request.url = `${base}@fs/${encodeURI(normalizePath(hicFile))}`;
          }
          const prefix = `${base}__local/genome/`;
          if (path?.startsWith(prefix)) {
            const file = genomeFiles.get(path.slice(prefix.length));
            if (file) {
              request.url = `${base}@fs/${encodeURI(normalizePath(file))}`;
            }
          }
          next();
        });
      },
    }],
    build: {
      rolldownOptions: {
        input: {
          portal: entry("./index.html"),
          hic: entry("./hic/index.html"),
          genomeBrowser: entry("./genome-browser/index.html"),
        },
      },
    },
  };
});
