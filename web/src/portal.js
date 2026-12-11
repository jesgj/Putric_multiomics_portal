import "./portal.css";

const releaseStatus = document.querySelector("#release-status");
const studyGenome = import.meta.env.DEV || import.meta.env.MODE === "study";
if (studyGenome) {
  document.querySelector("#genome-status").textContent = "Dec23 assembly with ATAC-seq and WGBS tracks.";
}

function showHicLink() {
  document.querySelector("#hic-link").hidden = false;
  document.querySelector("#hic-availability").hidden = true;
}

if (import.meta.env.DEV) showHicLink();

const motionToggle = document.querySelector(".motion-toggle");

motionToggle.addEventListener("click", () => {
  const paused = document.body.classList.toggle("motion-paused");
  motionToggle.textContent = paused ? "Resume motion" : "Pause motion";
});
motionToggle.hidden = false;

async function loadAtlasConfig() {
  const response = await fetch(`${import.meta.env.BASE_URL}config/atlas.json`);
  if (!response.ok) {
    throw new Error(`Atlas configuration returned HTTP ${response.status}`);
  }

  const config = await response.json();
  releaseStatus.textContent = config.release
    ? `Release: ${config.release}`
    : "Study release in preparation.";

  if (config.hicMapUrl) showHicLink();

  for (const link of document.querySelectorAll("[data-arrayexpress]")) {
    const accession = config.arrayExpressAccessions?.[link.dataset.arrayexpress];
    if (!/^E-MTAB-\d+$/.test(accession)) continue;
    link.href = `https://www.ebi.ac.uk/biostudies/arrayexpress/studies/${accession}`;
    link.textContent = `ArrayExpress · ${accession}`;
    link.hidden = false;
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
