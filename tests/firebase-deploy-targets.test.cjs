const assert = require("node:assert/strict");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

async function loadDetect() {
  return import(pathToFileURL(require("node:path").resolve(__dirname, "../scripts/detect-firebase-deploy-targets.mjs")));
}

test("function-only changes deploy that codebase and required indexes", async () => {
  const { classifyChangedFiles } = await loadDetect();
  const targets = classifyChangedFiles(["functions/index.js", "functions/deadline-jobs.js"]);
  assert.equal(targets["functions-default"], true);
  assert.equal(targets.indexes, true);
  assert.equal(targets.hosting, false);
  assert.equal(targets["functions-x"], false);
  assert.equal(targets["functions-line"], false);
  assert.equal(targets["firestore-rules"], false);
});

test("hosting assets do not redeploy unrelated function codebases", async () => {
  const { classifyChangedFiles } = await loadDetect();
  const targets = classifyChangedFiles(["js/app-main.js", "card_vectors.json"]);
  assert.equal(targets.hosting, true);
  assert.equal(targets.indexes, false);
  assert.equal(targets["functions-default"], false);
  assert.equal(targets["functions-x"], false);
  assert.equal(targets["firestore-rules"], false);
});

test("workflow changes redeploy every target", async () => {
  const { classifyChangedFiles } = await loadDetect();
  const targets = classifyChangedFiles([".github/workflows/firebase-deploy.yml"]);
  for (const value of Object.values(targets)) assert.equal(value, true);
});

test("a failed job is selected again when its files changed since the last success", async () => {
  const { targetsFromHistory } = await loadDetect();
  const head = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const targets = targetsFromHistory(
    {
      indexes: head,
      hosting: head,
      "firestore-rules": head,
      "functions-default": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "functions-x": head,
      "functions-line": head
    },
    head,
    {
      commitExists: () => true,
      diffFiles: (base) => (base.startsWith("aaaa") ? ["functions/index.js"] : [])
    }
  );
  assert.equal(targets["functions-default"], true);
  assert.equal(targets.indexes, true);
  assert.equal(targets.hosting, false);
});

test("each functions deploy job installs every codebase firebase-tools analyzes", () => {
  const workflow = require("node:fs").readFileSync(
    require("node:path").resolve(__dirname, "../.github/workflows/firebase-deploy.yml"),
    "utf8"
  );
  for (const job of ["\n  functions-default:", "\n  functions-x:", "\n  functions-line:"]) {
    const start = workflow.indexOf(job);
    assert.notEqual(start, -1, job);
    const next = workflow.indexOf("\n  functions-", start + job.length);
    const rules = workflow.indexOf("\n  firestore-rules:", start + job.length);
    const end = [next, rules].filter((index) => index !== -1).sort((a, b) => a - b)[0] || workflow.length;
    const block = workflow.slice(start, end);
    assert.match(block, /working-directory: functions\n/);
    assert.match(block, /working-directory: functions-x\n/);
    assert.match(block, /working-directory: functions-line\n/);
  }
});

test("card vector version follows the file hash", async () => {
  const { cardVectorsVersion } = await import(pathToFileURL(require("node:path").resolve(__dirname, "../scripts/stamp-card-vectors-version.mjs")));
  const first = cardVectorsVersion(Buffer.from("one"));
  const second = cardVectorsVersion(Buffer.from("two"));
  assert.equal(first.length, 16);
  assert.notEqual(first, second);
});
