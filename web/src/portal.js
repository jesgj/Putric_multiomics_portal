import "./portal.css";

const releaseStatus = document.querySelector("#release-status");

async function loadAtlasConfig() {
  const response = await fetch(`${import.meta.env.BASE_URL}config/atlas.json`);
  if (!response.ok) {
    throw new Error(`Atlas configuration returned HTTP ${response.status}`);
  }

  const config = await response.json();
  releaseStatus.textContent = config.release
    ? `Release: ${config.release}`
    : "Study release in preparation.";

  if (import.meta.env.DEV || import.meta.env.MODE === "study") {
    document.querySelector("#genome-status").textContent = "Dec23 assembly with ATAC-seq and WGBS tracks.";
  } else if (config.assemblyId) {
    document.querySelector("#genome-status").textContent =
      `Genome browser in preparation. Reference assembly: ${config.assemblyId}.`;
  }

  if (config.singleNucleusAppUrl) {
    const url = new URL(config.singleNucleusAppUrl, document.baseURI);
    if (url.protocol === "https:" || url.protocol === "http:") {
      const link = document.querySelector("#expression-link");
      link.href = url.href;
      link.hidden = false;
      document.querySelector("#expression-status").hidden = true;
    }
  }
}

loadAtlasConfig().catch((error) => {
  console.error(error);
  releaseStatus.textContent = "Atlas configuration could not be loaded.";
});
