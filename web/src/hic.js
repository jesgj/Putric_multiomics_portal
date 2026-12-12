import "./portal.css";
import "./hic.css";

const status = document.querySelector("#hic-status");
const announcement = document.querySelector("#hic-announcement");
const container = document.querySelector("#hic-viewer");
const siteBase = new URL(import.meta.env.BASE_URL, document.baseURI);
const localAssets = typeof __LOCAL_GENOME_ASSETS__ === "object" && __LOCAL_GENOME_ASSETS__
  ? __LOCAL_GENOME_ASSETS__
  : {};

const retry = document.querySelector("#hic-retry");
const labelledButtons = new WeakSet();
const wiredMenus = new WeakSet();
const observedLocks = new WeakSet();

function labelControls(root) {
  const labels = {
    ".hic-chromosome-goto-container input": "Map locus",
    ".hic-resolution-selector-container select": "Map resolution",
    ".hic-normalization-selector-container select": "Normalization",
    ".hic-colorscale-widget-container input": "Color scale threshold",
    '[name="x-axis-selector"]': "Horizontal contig",
    '[name="y-axis-selector"]': "Vertical contig",
  };
  for (const [selector, label] of Object.entries(labels)) {
    root.querySelector(selector)?.setAttribute("aria-label", label);
  }

  // Juicebox renders these pointer controls as icons and divs.
  const buttons = {
    ".hic-navbar-container .fa-bars": "Map settings",
    ".hic-menu .fa-times": "Close map settings",
    '[name="y-axis-selector"] + div': "Apply contig selection",
    "#hic-resolution-label-container": "Lock resolution",
    ".hic-colorscale-widget-container .fa-minus": "Decrease color scale threshold",
    ".hic-colorscale-widget-container .fa-plus": "Increase color scale threshold",
  };
  for (const [selector, label] of Object.entries(buttons)) {
    const control = root.querySelector(selector);
    if (!control) continue;
    control.setAttribute("role", "button");
    control.setAttribute("aria-label", label);
    control.tabIndex = 0;
    if (labelledButtons.has(control)) continue;
    labelledButtons.add(control);
    control.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      if (event.key === "Enter") control.click();
    });
    control.addEventListener("keyup", (event) => {
      if (event.key !== " ") return;
      event.preventDefault();
      control.click();
    });
  }

  const menu = root.querySelector(".hic-menu");
  const opener = root.querySelector(".hic-navbar-container .fa-bars");
  const closer = root.querySelector(".hic-menu .fa-times");
  if (menu && opener && closer) {
    if (!wiredMenus.has(opener)) {
      wiredMenus.add(opener);
      opener.setAttribute("aria-expanded", "false");
      opener.addEventListener("click", () => {
        const open = menu.style.display !== "none";
        opener.setAttribute("aria-expanded", String(open));
        if (open) closer.focus();
      });
      closer.addEventListener("click", () => {
        opener.setAttribute("aria-expanded", "false");
        opener.focus();
      });
      menu.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closer.click();
      });
    }
  }

  const lock = root.querySelector("#hic-resolution-label-container");
  const icon = lock?.querySelector("#hic-resolution-lock");
  if (!icon) return;
  const syncLock = () => lock.setAttribute("aria-pressed", String(icon.classList.contains("fa-lock")));
  if (!observedLocks.has(lock)) {
    observedLocks.add(lock);
    new MutationObserver(syncLock).observe(icon, { attributes: true, attributeFilter: ["class"] });
  }
  syncLock();
}

async function loadStudyMap() {
  status.textContent = "Loading Hi-C map…";
  announcement.textContent = "";
  retry.hidden = true;
  let browser;
  try {
    const source = await getStudyMap();
    if (!source) {
      status.textContent = announcement.textContent = "The gonodendron map is not available on this site yet.";
      return;
    }
    const [{ default: juicebox }] = await Promise.all([
      import("juicebox.js"),
      import("juicebox.js/dist/css/juicebox.css"),
      import("font-awesome/css/font-awesome.min.css"),
    ]);
    browser = await juicebox.createBrowser(container, {});
    labelControls(container);
    const { url, name } = source;
    await browser.loadHicFileOrThrow({ url, name });
    // Juicebox rebuilds parts of its UI while loading the map.
    labelControls(container);
    status.textContent = "";
    announcement.textContent = "Hi-C map ready.";
  } catch (error) {
    console.error(error);
    browser?.dispose();
    container.replaceChildren();
    retry.hidden = false;
    status.textContent = announcement.textContent = "Could not load the Hi-C map.";
  }
}

async function getStudyMap() {
  const response = await fetch(new URL("config/atlas.json", siteBase));
  if (!response.ok) throw new Error(`Atlas configuration returned HTTP ${response.status}`);
  const { hicMapUrl, arrayExpressAccessions } = await response.json();
  const accession = arrayExpressAccessions?.["hi-c"];
  if (/^E-MTAB-\d+$/.test(accession)) {
    const link = document.querySelector("#hic-archive-link");
    link.href = `https://www.ebi.ac.uk/biostudies/arrayexpress/studies/${accession}`;
    link.textContent = `Data source · ArrayExpress · ${accession} ↗`;
    link.hidden = false;
  }
  // In development, prefer the local study matrix when the Vite build
  // reports that it is available. Production always uses the configured URL.
  const localHic =
    localAssets.hic === true ||
    (typeof __LOCAL_HIC__ !== "undefined" && __LOCAL_HIC__ === true);
  const source = import.meta.env.DEV && localHic
    ? "__local/HiC_GD.hic"
    : hicMapUrl;
  return source && { url: new URL(source, siteBase).href, name: "Gonodendron contact map" };
}

retry.addEventListener("click", loadStudyMap);
void loadStudyMap();
