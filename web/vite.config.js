import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const entry = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  build: {
    rolldownOptions: {
      input: {
        portal: entry("./index.html"),
        hic: entry("./hic/index.html"),
        genomeBrowser: entry("./genome-browser/index.html"),
      },
    },
  },
});
