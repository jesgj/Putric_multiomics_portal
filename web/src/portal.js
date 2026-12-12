import "./home.css";

const releaseStatus = document.querySelector("#release-status");

function showHicLink() {
  document.querySelector("#hic-link").hidden = false;
  document.querySelector("#hic-availability").hidden = true;
}

if (import.meta.env.DEV) showHicLink();

const motionToggle = document.querySelector(".motion-toggle");

const ocean = document.querySelector(".ocean img");
import("./ocean.js").then(({ animateOcean }) => animateOcean(ocean, motionToggle)).catch(console.warn);

async function loadAtlasConfig() {
  const response = await fetch(`${import.meta.env.BASE_URL}config/atlas.json`);
  if (!response.ok) {
    throw new Error(`Atlas configuration returned HTTP ${response.status}`);
  }

  const config = await response.json();
  if (config.release) {
    releaseStatus.textContent = `Release: ${config.release}`;
    releaseStatus.hidden = false;
  }

  if (config.hicMapUrl) showHicLink();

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
  releaseStatus.hidden = false;
});

const allowReflection = matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)");
for (const panel of document.querySelectorAll(".viewers section")) {
  panel.addEventListener("pointermove", (event) => {
    if (!allowReflection.matches) return;
    const rect = panel.getBoundingClientRect();
    panel.style.setProperty("--x", `${event.clientX - rect.left}px`);
    panel.style.setProperty("--y", `${event.clientY - rect.top}px`);
  });
}
