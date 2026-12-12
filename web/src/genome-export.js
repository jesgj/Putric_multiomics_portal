const palette = {
  background: ["Background", "#081b2c", "#ffffff"],
  foreground: ["Labels", "#d2e9f1", "#172535"],
  stroke: ["Axes", "#7295ad", "#475569"],
  genes: ["Gene arrows", "#a8deee", "#245572"],
  exons: ["Exons", "#d2e9f1", "#183c59"],
  atac: ["ATAC-seq", "#82c7ed", "#1768a6"],
  peaks: ["ATAC peaks", "#a5f4de", "#00816b"],
  wgbs: ["WGBS", "#c5b4ff", "#7046ae"],
  fwd: ["RNA forward", "#eab978", "#ac5900"],
  rev: ["RNA reverse", "#f0a8c0", "#b4316d"],
  promoters: ["Promoters", "#f6b6a8", "#bd4537"],
  distal: ["Distal peaks", "#edce83", "#946600"],
  repeats: ["RepeatMasker", "#9ad0ba", "#397961"],
};
const keys = Object.keys(palette);

export function readColors(query) {
  const values = query.get("colors")?.split(".") ?? [];
  return Object.fromEntries(keys.map((key, i) => [
    key, /^[\da-f]{6}$/i.test(values[i]) ? "#" + values[i] : palette[key][1],
  ]));
}

export function setPlotStyle(container, colors) {
  // GenomeSpy uses the plot foreground for tooltip text but light-dark()
  // for its surface. Choose the surface with higher contrast for that text.
  const [r, g, b] = colors.foreground.slice(1).match(/../g).map(hex => {
    const channel = parseInt(hex, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  container.style.colorScheme = luminance < 0.22 ? "light" : "dark";
  for (const key of ["background", "foreground", "stroke"]) {
    container.style.setProperty("--genome-spy-" + key, colors[key]);
  }
  if (colors.stroke !== palette.stroke[1]) {
    container.style.setProperty("--genome-spy-chromosome-tick", colors.stroke);
  }
}

async function makeFigure(api, background, format) {
  if (format === "svg") {
    const result = await api.imageExport.svg({
      background, rasterization: { maxVectorInstances: 20000, pixelRatio: 2 },
    });
    return { blob: result.blob, note: [
      result.rasterized.length ? "Dense layers are embedded as images." : "",
      ...result.warnings,
    ].filter(Boolean).join(" ") };
  }
  const { width, height } = api.getLogicalCanvasSize();
  const pixelRatio = Math.min(2, 8192 / Math.max(width, height));
  const { blob } = await api.imageExport.raster({ background, pixelRatio });
  if (format === "png") return { blob };
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({
    orientation: width > height ? "landscape" : "portrait",
    unit: "pt", format: [width * 0.75, height * 0.75], compress: true,
  });
  pdf.addImage(new Uint8Array(await blob.arrayBuffer()), "PNG", 0, 0, width * 0.75, height * 0.75);
  return { blob: pdf.output("blob") };
}

export function bindFigureControls(api, colors, study, currentLocus) {
  const panel = document.querySelector("#figure-tools");
  const fields = panel.querySelector(".figure-colors");
  const status = panel.querySelector("[role=status]");
  const toggle = panel.querySelector("#toggle-colors");
  const picker = panel.querySelector("#track-palette");
  toggle.onclick = () => {
    picker.hidden = !picker.hidden;
    toggle.setAttribute("aria-expanded", String(!picker.hidden));
  };
  const inputs = new Map();
  for (const key of study ? keys : keys.slice(0, 3)) {
    const label = key === "background"
      ? panel.querySelector(".plot-background")
      : document.createElement("label");
    const input = document.createElement("input");
    input.type = "color";
    input.value = colors[key];
    inputs.set(key, input);
    label.append(input, palette[key][0]);
    if (key !== "background") fields.append(label);
  }

  const apply = panel.querySelector("#apply-colors");
  const exports = panel.querySelectorAll("[data-format]");
  function updateButtons() {
    const dirty = [...inputs].some(([key, input]) => colors[key] !== input.value);
    apply.hidden = !dirty;
    for (const button of exports) button.disabled = dirty;
    status.textContent = dirty ? "Apply colors before downloading." : "";
  }
  panel.addEventListener("input", updateButtons);
  for (const button of panel.querySelectorAll("[data-preset]")) {
    button.onclick = () => {
      for (const [key, input] of inputs) input.value = palette[key][button.dataset.preset];
      updateButtons();
    };
  }
  apply.onclick = () => {
    const query = new URLSearchParams(location.search);
    query.set("locus", currentLocus());
    const values = keys.map(key => inputs.get(key)?.value ?? palette[key][1]);
    if (values.every((value, i) => value === palette[keys[i]][1])) query.delete("colors");
    else query.set("colors", values.map(value => value.slice(1)).join("."));
    location.search = query.toString();
  };

  for (const button of exports) {
    button.onclick = async () => {
      const format = button.dataset.format;
      const locus = currentLocus();
      const controls = panel.querySelector("fieldset");
      controls.disabled = true;
      status.textContent = "Preparing " + format.toUpperCase() + "…";
      try {
        // The custom sources debounce zoom requests by up to 450 ms. GenomeSpy's
        // interval readiness check can wait indefinitely for zoom-hidden layers.
        await new Promise(resolve => setTimeout(resolve, 500));
        const deadline = performance.now() + 30000;
        while (api.dataLoading.getSnapshot().some(source => source.status === "loading")) {
          if (currentLocus() !== locus) throw new Error("View changed. Please download again.");
          if (performance.now() >= deadline) throw new Error("Tracks are still loading. Try again when ready.");
          status.textContent = "Waiting for tracks to load…";
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        status.textContent = "Preparing " + format.toUpperCase() + "…";
        if (api.dataLoading.getSnapshot().some(source => source.status === "error")) {
          throw new Error("Some tracks failed to load. Reload before exporting.");
        }
        const { blob, note } = await makeFigure(api, colors.background, format);
        if (currentLocus() !== locus) throw new Error("View changed. Please download again.");
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "atlas-" + (locus === "*" ? "whole-genome" : locus.replace(/[^\w.-]/g, "_")) + "." + format;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        status.textContent = note || format.toUpperCase() + " ready.";
      } catch (error) {
        status.textContent = "Export failed. " + error.message;
      } finally {
        controls.disabled = false;
      }
    };
  }
  panel.hidden = false;
}
