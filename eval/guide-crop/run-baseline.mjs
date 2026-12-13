import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL_ID = "Xenova/dinov2-base";
const CHROME_PATH = "/usr/bin/google-chrome";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function polygonArea(points) {
  let twiceArea = 0;
  for (let index = 0; index < points.length; index++) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    twiceArea += current.x * next.y - next.x * current.y;
  }
  return Math.abs(twiceArea) / 2;
}

function polygonIntersection(subject, clip) {
  let output = subject;
  const signedArea = clip.reduce((sum, point, index) => {
    const next = clip[(index + 1) % clip.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0);
  const orientation = Math.sign(signedArea) || 1;
  for (let edge = 0; edge < clip.length; edge++) {
    const start = clip[edge];
    const end = clip[(edge + 1) % clip.length];
    const input = output;
    output = [];
    if (!input.length) break;
    const inside = (point) => orientation * (
      (end.x - start.x) * (point.y - start.y)
      - (end.y - start.y) * (point.x - start.x)
    ) >= -1e-8;
    const intersection = (a, b) => {
      const dx1 = b.x - a.x;
      const dy1 = b.y - a.y;
      const dx2 = end.x - start.x;
      const dy2 = end.y - start.y;
      const denominator = dx1 * dy2 - dy1 * dx2;
      if (Math.abs(denominator) < 1e-10) return { ...b };
      const t = ((start.x - a.x) * dy2 - (start.y - a.y) * dx2) / denominator;
      return { x: a.x + t * dx1, y: a.y + t * dy1 };
    };
    let previous = input[input.length - 1];
    for (const current of input) {
      const currentInside = inside(current);
      const previousInside = inside(previous);
      if (currentInside) {
        if (!previousInside) output.push(intersection(previous, current));
        output.push(current);
      } else if (previousInside) {
        output.push(intersection(previous, current));
      }
      previous = current;
    }
  }
  return output;
}

function measureQuad(truth, predicted, width, height) {
  if (!truth || !predicted || truth.length !== 4 || predicted.length !== 4) {
    return { iou: 0, meanCornerErrorPx: null, meanCornerErrorPercent: null };
  }
  const toPixels = (quad) => quad.map((point) => ({ x: point.x * width, y: point.y * height }));
  const truthPixels = toPixels(truth);
  const predictedPixels = toPixels(predicted);
  const truthArea = polygonArea(truthPixels);
  const predictedArea = polygonArea(predictedPixels);
  const intersectionArea = polygonArea(polygonIntersection(truthPixels, predictedPixels));
  const unionArea = truthArea + predictedArea - intersectionArea;
  const meanCornerErrorPx = truthPixels.reduce((sum, point, index) => (
    sum + Math.hypot(point.x - predictedPixels[index].x, point.y - predictedPixels[index].y)
  ), 0) / 4;
  const longEdgePx = Math.max(
    Math.hypot(truthPixels[1].x - truthPixels[0].x, truthPixels[1].y - truthPixels[0].y),
    Math.hypot(truthPixels[2].x - truthPixels[1].x, truthPixels[2].y - truthPixels[1].y),
    Math.hypot(truthPixels[3].x - truthPixels[2].x, truthPixels[3].y - truthPixels[2].y),
    Math.hypot(truthPixels[0].x - truthPixels[3].x, truthPixels[0].y - truthPixels[3].y)
  );
  return {
    iou: unionArea > 0 ? intersectionArea / unionArea : 0,
    meanCornerErrorPx,
    meanCornerErrorPercent: longEdgePx > 0 ? meanCornerErrorPx / longEdgePx * 100 : null
  };
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function summarize(rows) {
  const positive = rows.filter((row) => row.truth);
  const detected = positive.filter((row) => row.detection);
  const values = (field) => detected.map((row) => row[field]).filter(Number.isFinite);
  return {
    cases: positive.length,
    detected: detected.length,
    detectionRate: positive.length ? detected.length / positive.length : null,
    iouMean: average(positive.map((row) => row.iou)),
    iouMedian: percentile(positive.map((row) => row.iou), 0.5),
    iouAtLeast080: positive.filter((row) => row.iou >= 0.8).length / Math.max(1, positive.length),
    iouAtLeast090: positive.filter((row) => row.iou >= 0.9).length / Math.max(1, positive.length),
    iouAtLeast095: positive.filter((row) => row.iou >= 0.95).length / Math.max(1, positive.length),
    cornerErrorMedianPx: percentile(values("meanCornerErrorPx"), 0.5),
    cornerErrorMedianPercent: percentile(values("meanCornerErrorPercent"), 0.5),
    dinoSimilarityMean: average(values("dinoSimilarity")),
    dinoSimilarityMedian: percentile(values("dinoSimilarity"), 0.5),
    processingTimeMedianMs: percentile(rows.map((row) => row.medianDetectionMs), 0.5),
    processingTimeP90Ms: percentile(rows.map((row) => row.medianDetectionMs), 0.9)
  };
}

function decodePng(dataUrl) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || "");
  assert(match, "Browser returned an invalid PNG data URL");
  return Buffer.from(match[1], "base64");
}

function flattenEmbedding(output) {
  const data = output?.data;
  assert(data && Number.isSafeInteger(data.length) && data.length, "DINOv2 returned an empty embedding");
  const dims = output.dims || [];
  let vector;
  if (dims.length === 2 && dims[1] === 768 && data.length === 768) {
    vector = Float64Array.from(data);
  } else if (dims.length === 3 && dims[2] === 768 && data.length === dims[1] * dims[2]) {
    vector = new Float64Array(768);
    for (let token = 0; token < dims[1]; token++) {
      const offset = token * 768;
      for (let index = 0; index < 768; index++) vector[index] += data[offset + index];
    }
    for (let index = 0; index < 768; index++) vector[index] /= dims[1];
  } else if (data.length === 768) {
    vector = Float64Array.from(data);
  } else {
    throw new Error(`Unexpected DINOv2 embedding shape: [${dims.join(", ")}]`);
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  assert(Number.isFinite(norm) && norm > 0, "DINOv2 returned an invalid embedding norm");
  return Array.from(vector, (value) => value / norm);
}

function cosineSimilarity(left, right) {
  return left.reduce((sum, value, index) => sum + value * right[index], 0);
}

function toReportRow(result) {
  const predicted = result.detection?.corners || null;
  const geometry = measureQuad(result.truth, predicted, result.width, result.height);
  return {
    id: result.id,
    category: result.category,
    seed: result.seed,
    truth: result.truth,
    predicted,
    detection: !!result.detection,
    confidence: result.detection?.confidence ?? null,
    focus: result.detection?.focus ?? null,
    edgeScore: result.detection?.edgeScore ?? null,
    ...geometry,
    medianDetectionMs: result.medianDetectionMs,
    p90DetectionMs: result.p90DetectionMs,
    dinoSimilarity: null
  };
}

function compareReports(baseline, rows) {
  const before = baseline.cases || [];
  const initiallyMissed = before.filter((row) => !row.detection);
  const current = new Map(rows.map((row) => [row.id, row]));
  const byCategory = {};
  for (const row of initiallyMissed) {
    const category = row.category || "unknown";
    const after = current.get(row.id);
    if (!byCategory[category]) {
      byCategory[category] = { baselineMisses: 0, newlyDetected: 0, stillUndetected: 0 };
    }
    byCategory[category].baselineMisses++;
    if (after?.detection) byCategory[category].newlyDetected++;
    else byCategory[category].stillUndetected++;
  }
  const recovered = initiallyMissed.filter((row) => current.get(row.id)?.detection).length;
  return {
    baseline: baseline.summary,
    current: summarize(rows),
    originalMisses: initiallyMissed.length,
    newlyDetected: recovered,
    stillUndetected: initiallyMissed.length - recovered,
    byCategory
  };
}

async function main() {
  process.env.HF_HUB_DISABLE_TELEMETRY = "1";
  const runDino = process.argv.includes("--with-dino");
  const { pipeline } = runDino ? await import("@huggingface/transformers") : {};
  const detectorSource = await readFile(path.join(ROOT, "card-frame-detector.js"), "utf8");
  const insetMatch = detectorSource.match(/\bconst WARP_INSET\s*=\s*([0-9.]+)\s*;/);
  assert(insetMatch, "Could not read WARP_INSET from card-frame-detector.js");
  const warpInset = Number(insetMatch[1]);
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-background-networking"]
  });
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "guide-crop-baseline-"));
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ path: path.join(ROOT, "card-frame-detector.js") });
    await page.addScriptTag({ path: path.join(HERE, "scenes.js") });
    const results = await page.evaluate(() => (
      window.GuideCropScenes.renderAndDetect(window.__cardFrameDetector)
    ));
    assert(results.length > 0, "Synthetic dataset is empty");
    const rows = results.map(toReportRow);

    const images = [];
    if (runDino) {
      for (const result of results) {
        if (!result.reference || !result.crop) continue;
        const referencePath = path.join(tempDir, `${result.id}-reference.png`);
        const cropPath = path.join(tempDir, `${result.id}-crop.png`);
        await writeFile(referencePath, decodePng(result.reference));
        await writeFile(cropPath, decodePng(result.crop));
        images.push({ id: result.id, referencePath, cropPath });
      }
    }

    const embeddings = new Map();
    let dino = { status: runDino ? "complete" : "skipped", model: MODEL_ID, error: null };
    if (runDino) {
      console.log(`Loading ${MODEL_ID}; only local synthetic crop files are used as model inputs.`);
      try {
      const extractor = await pipeline("image-feature-extraction", MODEL_ID);
      for (let index = 0; index < images.length; index++) {
        const image = images[index];
        const reference = flattenEmbedding(await extractor(image.referencePath, { pooling: "mean", normalize: true }));
        const crop = flattenEmbedding(await extractor(image.cropPath, { pooling: "mean", normalize: true }));
        embeddings.set(image.id, cosineSimilarity(reference, crop));
        if ((index + 1) % 5 === 0 || index + 1 === images.length) {
          console.log(`DINOv2 ${index + 1}/${images.length}`);
        }
      }
      } catch (error) {
        dino = { status: "unavailable", model: MODEL_ID, error: error?.message || String(error) };
        console.error(`DINOv2 metric unavailable: ${dino.error}`);
      }
    }
    for (const row of rows) {
      if (embeddings.has(row.id)) row.dinoSimilarity = embeddings.get(row.id);
    }

    const byCategory = {};
    for (const category of new Set(rows.map((row) => row.category))) {
      const categoryRows = rows.filter((row) => row.category === category);
      if (category === "negative") {
        byCategory[category] = {
          cases: categoryRows.length,
          falsePositives: categoryRows.filter((row) => row.detection).length,
          medianDetectionMs: percentile(categoryRows.map((row) => row.medianDetectionMs), 0.5)
        };
      } else {
        byCategory[category] = summarize(categoryRows);
      }
    }
    const compareArg = process.argv.find((arg) => arg.startsWith("--compare="));
    const comparison = compareArg
      ? compareReports(JSON.parse(await readFile(path.resolve(ROOT, compareArg.slice("--compare=".length)), "utf8")), rows)
      : null;
    const report = {
      generatedAt: new Date().toISOString(),
      model: MODEL_ID,
      dino,
      embedding: "L2-normalized mean-pooled DINOv2 token features; cosine similarity to a ground-truth warp",
      environment: {
        browser: "Google Chrome headless",
        browserVersion: await browser.version(),
        imageSize: "720x1000",
        detectorAnalysisMax: 230,
        outputSize: "660x1020",
        warpInset,
        warpInsetPercent: warpInset * 100
      },
      summary: summarize(rows),
      comparison,
      negativeCases: {
        cases: rows.filter((row) => row.category === "negative").length,
        falsePositives: rows.filter((row) => row.category === "negative" && row.detection).length
      },
      byCategory,
      cases: rows
    };
    const outputArg = process.argv.find((arg) => arg.startsWith("--output="));
    const outputPath = outputArg
      ? path.resolve(ROOT, outputArg.slice("--output=".length))
      : path.join(HERE, "baseline.json");
    await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({
      output: path.relative(ROOT, outputPath),
      dino: report.dino,
      summary: report.summary,
      comparison: report.comparison,
      negativeCases: report.negativeCases,
      byCategory: report.byCategory
    }, null, 2));
    if (runDino && dino.status !== "complete") {
      throw new Error(`Baseline saved with incomplete DINOv2 metric: ${dino.error}`);
    }
  } finally {
    await browser.close();
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
