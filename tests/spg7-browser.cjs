// Optional integration test. See tests/README.md for the study data requirements.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

async function check(browser, base, mode) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.addInitScript(mode => {
      const fetchRange = window.fetch;
      const faults = window.faults = {};
      window.fetch = async (input, init) => {
        const response = await fetchRange(input, init);
        if (mode === "normal" || response.status !== 206) return response;
        const file = response.url.split("/").pop();
        const range = new Headers(init?.headers).get("range");
        // Break a chromosome tree read and a separate zoom index read.
        const header = file === "RNAseq_GD_1.fwd.bw" && range === "bytes=344-375";
        const index = file === "RNAseq_GD_1.rev.bw" && range?.match(/^bytes=(\d+)-(\d+)$/);
        if (!header && !(index && index[2] - index[1] === 47)) return response;
        if (mode === "once" && faults[file]) return response;
        faults[file] = (faults[file] ?? 0) + 1;
        const bytes = await response.arrayBuffer();
        return new Response(bytes.slice(0, 1), { status: 206, headers: response.headers });
      };
    }, mode);
    await page.goto(new URL("genome-browser/", base).href);
    await page.fill("#feature-query", "SPG7");
    await page.locator(".feature-result").filter({ hasText: /mikado\.scaffold_1G17\b/ }).click();
    await page.waitForFunction(() => document.querySelector("#locus-input").value.replaceAll(",", "") === "scaffold_1:8759-124965");
    await page.check('input[name="rna"][value="GD"]');
    await page.click("#rna-track-form button");
    await page.waitForURL(url => url.searchParams.get("rna") === "GD");
    assert.equal(new URL(page.url()).searchParams.get("locus"), "scaffold_1:8759-124965");
    let download;
    page.on("download", d => { download = d; });
    await page.click('[data-format="png"]');
    const status = page.locator("#figure-tools [role=status]");
    await status.filter({ hasText: /ready|failed/i }).waitFor({ timeout: 45000 });
    const faults = await page.evaluate(() => window.faults);
    console.log(mode, faults, await status.innerText());
    if (mode !== "normal") assert.equal(Object.keys(faults).length, 2);
    if (mode === "persistent") {
      assert.match(await status.innerText(), /tracks failed/i);
      assert.equal(download, undefined);
    } else {
      assert.match(await status.innerText(), /PNG ready/);
      download ??= await page.waitForEvent("download");
      const file = require("node:fs").readFileSync(await download.path());
      assert.equal(file.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    }
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ chromiumSandbox: true, args: ["--enable-unsafe-swiftshader"] });
  try {
    for (const mode of ["normal", "once", "persistent"]) {
      await check(browser, process.argv[2] ?? "http://127.0.0.1:5173/", mode);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
