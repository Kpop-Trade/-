const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const gachaSource = fs.readFileSync(path.join(root, "js/daily-gacha.js"), "utf8");
const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
const OLD_PACK_GRADIENT = /#6366f1,\s*#ec4899,\s*#f59e0b/;
const OLD_PACK_RGB = "rgb(99, 102, 241)";

let browser;
after(async () => {
  if (browser) await browser.close();
});

function chromeLaunchOptions() {
  const executablePath = process.env.CHROMIUM_PATH
    || (fs.existsSync("/usr/local/bin/google-chrome") ? "/usr/local/bin/google-chrome" : "");
  return {
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
    ...(executablePath ? { executablePath } : {})
  };
}

async function openPackModal({ delayThreeMs = 0, blockThree = false } = {}) {
  browser ||= await chromium.launch(chromeLaunchOptions());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("https://daily-gacha.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>"
    }));
  await page.route("https://cdn.jsdelivr.net/**", async (route) => {
    if (blockThree) {
      await route.abort();
      return;
    }
    if (delayThreeMs) await new Promise((resolve) => setTimeout(resolve, delayThreeMs));
    await route.continue();
  });
  await page.goto("https://daily-gacha.test/");
  await page.addScriptTag({ content: gachaSource });
  await page.evaluate(() => window.DailyGacha.open());
  return page;
}

async function packSnapshot(page) {
  return page.evaluate(() => {
    const pack = document.querySelector("#daily-gacha-modal .dg-pack");
    const style = pack ? getComputedStyle(pack) : null;
    return {
      exists: !!pack,
      webglReady: pack?.classList.contains("dg-webgl-ready") || false,
      backgroundImage: style?.backgroundImage || "",
      display: style?.display || "",
      width: style?.width || "",
      fallbackCss: document.getElementById("daily-gacha-fallback-style")?.textContent || ""
    };
  });
}

test("daily gacha source and cache key no longer ship the old pack fallback", () => {
  assert.doesNotMatch(gachaSource, OLD_PACK_GRADIENT);
  assert.doesNotMatch(gachaSource, /#daily-gacha-modal \.dg-pack \{/);
  assert.match(indexHtml, /js\/daily-gacha\.js\?v=20261231-pack-visual-fix/);
});

test("opening the pack does not flash the old rainbow pack while Three.js is loading", async () => {
  const page = await openPackModal({ delayThreeMs: 1800 });
  try {
    const immediate = await packSnapshot(page);
    assert.equal(immediate.exists, true);
    assert.equal(immediate.webglReady, false);
    assert.doesNotMatch(immediate.backgroundImage, new RegExp(OLD_PACK_RGB.replace(/[()]/g, "\\$&")));
    assert.match(immediate.backgroundImage, /linear-gradient/);
    assert.doesNotMatch(immediate.fallbackCss, OLD_PACK_GRADIENT);
    await page.waitForTimeout(400);
    const stillWaiting = await packSnapshot(page);
    assert.equal(stillWaiting.webglReady, false);
    assert.doesNotMatch(stillWaiting.backgroundImage, new RegExp(OLD_PACK_RGB.replace(/[()]/g, "\\$&")));
  } finally {
    await page.close();
  }
});

test("WebGL fallback keeps the current foil pack instead of the old rainbow pack", async () => {
  const page = await openPackModal({ blockThree: true });
  try {
    await page.waitForTimeout(300);
    const snapshot = await packSnapshot(page);
    assert.equal(snapshot.exists, true);
    assert.equal(snapshot.webglReady, false);
    assert.doesNotMatch(snapshot.backgroundImage, new RegExp(OLD_PACK_RGB.replace(/[()]/g, "\\$&")));
    assert.match(snapshot.backgroundImage, /linear-gradient/);
  } finally {
    await page.close();
  }
});

test("3D pack still becomes ready after the current visual is shown", async () => {
  const page = await openPackModal();
  try {
    const immediate = await packSnapshot(page);
    assert.doesNotMatch(immediate.backgroundImage, new RegExp(OLD_PACK_RGB.replace(/[()]/g, "\\$&")));
    await page.waitForFunction(
      () => document.querySelector("#daily-gacha-modal .dg-pack")?.classList.contains("dg-webgl-ready"),
      { timeout: 15000 }
    );
    const ready = await packSnapshot(page);
    assert.equal(ready.webglReady, true);
  } finally {
    await page.close();
  }
});
