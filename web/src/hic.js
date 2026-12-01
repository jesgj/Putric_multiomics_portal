import "./portal.css";
import "./hic.css";

const status = document.querySelector("#hic-status");
const container = document.querySelector("#hic-viewer");
const siteBase = new URL(import.meta.env.BASE_URL, document.baseURI);
async function loadStudyMap() {
  status.textContent = "Loading Hi-C map…";
  try {
    const source = await getStudyMap();
    if (!source) {
      status.textContent = "The gonodendron map is not available on this site yet.";
      return;
    }
    const [{ default: juicebox }] = await Promise.all([
      import("juicebox.js"),
      import("juicebox.js/dist/css/juicebox.css"),
      import("font-awesome/css/font-awesome.min.css"),
    ]);
    const browser = await juicebox.createBrowser(container, {});
    const { url, name } = source;
    await browser.loadHicFileOrThrow({ url, name });
    status.textContent = "";
  } catch (error) {
    console.error(error);
    status.textContent = "Could not load the Hi-C map.";
  }
}

async function getStudyMap() {
  const response = await fetch(new URL("config/atlas.json", siteBase));
  if (!response.ok) throw new Error(`Atlas configuration returned HTTP ${response.status}`);
  const { hicMapUrl } = await response.json();
  const source = hicMapUrl || (import.meta.env.DEV && "__local/HiC_GD.hic");
  return source && { url: new URL(source, siteBase).href, name: "Gonodendron contact map" };
}

void loadStudyMap();
