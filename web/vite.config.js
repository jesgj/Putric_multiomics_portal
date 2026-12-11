import { existsSync } from "node:fs";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, normalizePath, searchForWorkspaceRoot } from "vite";
import { atacConditions, repeatIndexFile, rnaFiles, studySamples, wgbsIndexFiles } from "./src/study-genome.js";

const entry = (path) => fileURLToPath(new URL(path, import.meta.url));
const hicFile = entry("../.tools/reviewer/downloads/E-MTAB-17439/HiC_GD.hic");

const genomeDir = entry("../.tools/genome-browser/");
const atacDir = entry("../.tools/reviewer/downloads/E-MTAB-17264/");
const rnaDir = entry("../data/rnaseq/");
const repeatIndex = entry(repeatIndexFile);
const hasRepeatIndex = existsSync(repeatIndex);
const localRnaFiles = rnaFiles.filter((name) => existsSync(rnaDir + name));
const localAtacReplicates = studySamples.every(
  (sample) =>
    existsSync(`${genomeDir}ATAC_${sample}.bb`) &&
    existsSync(`${atacDir}ATAC_${sample}.bw`),
);
const localAtacMeans = atacConditions.every(
  (condition) =>
    existsSync(`${genomeDir}ATAC_${condition}_mean.bw`) &&
    existsSync(`${genomeDir}ATAC_${condition}_shared.bb`),
);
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
  ...wgbsIndexFiles.map((name) => [name, entry(name)]),
  ...(hasRepeatIndex ? [[repeatIndexFile, repeatIndex]] : []),
  // RNA BigWigs travel with the site. Zenodo throttles the many concurrent
  // range requests the browser makes, so the 20 files are copied into Pages.
  ...rnaFiles.map((name) => [name, rnaDir + name]),
]);
const hasHic = existsSync(hicFile);

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, entry("."), "VITE_");
  const fastaUrl = env.VITE_REFERENCE_FASTA_URL;
  const atacUrl = env.VITE_ATAC_BASE_URL;
  const studyFiles = [...genomeFiles].filter(([name]) =>
    name !== "reference.fa" &&
    !(name.endsWith(".bw") && name.startsWith("ATAC_"))
  );
  return {
    define: {
      __LOCAL_GENOME_ASSETS__: JSON.stringify({
        fasta: existsSync(genomeFiles.get("reference.fa")),
        atac:
          [...genomeFiles]
            .filter(([name]) => name.startsWith("ATAC_"))
            .every(([, path]) => existsSync(path)),
        atacReplicates: localAtacReplicates,
        atacMeans: localAtacMeans,
        repeatIndex: hasRepeatIndex,
        rna: localRnaFiles.length === rnaFiles.length,
        hic: hasHic,
      }),
      __LOCAL_HIC__: JSON.stringify(hasHic),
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
        if (atacUrl && !/^https:\/\//.test(atacUrl)) {
          throw new Error("VITE_ATAC_BASE_URL must be an HTTPS directory URL.");
        }
        if (env.VITE_RNA_BASE_URL && !/^https:\/\//.test(env.VITE_RNA_BASE_URL)) {
          throw new Error("VITE_RNA_BASE_URL must be an HTTPS directory URL.");
        }
        if (env.VITE_WGBS_BASE_URL && !/^https:\/\//.test(env.VITE_WGBS_BASE_URL)) {
          throw new Error("VITE_WGBS_BASE_URL must be an HTTPS directory URL.");
        }
        for (const [name, path] of studyFiles) {
          const file = await stat(path).catch(() => undefined);
          if (!file?.isFile() || !file.size) throw new Error(`Missing study asset: ${name}`);
        }
      },
      async writeBundle(options) {
        if (mode !== "study") return;
        const directory = resolve(options.dir, "genome");
        await Promise.all(studyFiles.map(async ([name, path]) => {
          const target = resolve(directory, name);
          await mkdir(dirname(target), { recursive: true });
          await copyFile(path, target);
        }));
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
