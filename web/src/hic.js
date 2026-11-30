import juicebox from "juicebox.js";
import "juicebox.js/dist/css/juicebox.css";
import "font-awesome/css/font-awesome.min.css";
import "./portal.css";

const demoUrl = "https://raw.githubusercontent.com/aidenlab/straw/82fba9cf7f323a432bad4ac9a33d1ee65de00a47/R/inst/extdata/test.hic";
const demoButton = document.querySelector("#demo");
const fileInput = document.querySelector("#hic-file");
const status = document.querySelector("#hic-status");
const container = document.querySelector("#hic-viewer");
let browser;

async function loadMap(name, getFile) {
  demoButton.disabled = true;
  fileInput.disabled = true;
  status.textContent = `Loading ${name}…`;
  try {
    const file = await getFile();
    browser ??= await juicebox.createBrowser(container, {});
    await browser.loadHicFileOrThrow({ url: file, name });
    status.textContent = `Showing ${name}.`;
  } catch (error) {
    console.error(error);
    status.textContent = `Could not load ${name}.`;
  } finally {
    demoButton.disabled = false;
    fileInput.disabled = false;
    fileInput.value = "";
  }
}

demoButton.addEventListener("click", () => {
  loadMap("the public Straw test map (demo data)", async () => {
    const response = await fetch(demoUrl);
    if (!response.ok) throw new Error(`Demo download returned HTTP ${response.status}`);
    return new File([await response.blob()], "straw-test.hic");
  });
});

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (file) loadMap(file.name, () => file);
});
