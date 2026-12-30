#!/usr/bin/env node
/**
 * Decide which Firebase deploy jobs should run.
 * Compares HEAD with the last successful run of each job so a failed or
 * cancelled deploy is retried on the next push.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

export const JOBS = [
  "indexes",
  "hosting",
  "firestore-rules",
  "functions-default",
  "functions-x",
  "functions-line"
];

const SHARED_ALL = new Set([
  ".github/workflows/firebase-deploy.yml",
  "firebase.json",
  ".firebaserc"
]);

export function classifyChangedFiles(files) {
  const changed = new Set(files || []);
  const targets = Object.fromEntries(JOBS.map((job) => [job, false]));
  if ([...changed].some((file) => SHARED_ALL.has(file))) {
    for (const job of JOBS) targets[job] = true;
    return targets;
  }
  for (const file of changed) {
    if (file === "firestore.indexes.json" || file === "scripts/deploy-firestore-indexes.mjs") {
      targets.indexes = true;
    }
    if (
      file === "firestore.rules" ||
      file === "storage.rules" ||
      file === "scripts/deploy-storage-rules.mjs"
    ) {
      targets["firestore-rules"] = true;
    }
    if (file === "scripts/detect-firebase-deploy-targets.mjs") {
      for (const job of JOBS) targets[job] = true;
      continue;
    }
    if (file === "functions" || file.startsWith("functions/")) targets["functions-default"] = true;
    if (file === "functions-x" || file.startsWith("functions-x/")) targets["functions-x"] = true;
    if (file === "functions-line" || file.startsWith("functions-line/")) targets["functions-line"] = true;
    if (file.startsWith("functions/") || file.startsWith("functions-x/") || file.startsWith("functions-line/")) {
      continue;
    }
    if (
      file === "firestore.rules" ||
      file === "firestore.indexes.json" ||
      file === "storage.rules" ||
      file === "scripts/deploy-storage-rules.mjs" ||
      file === "scripts/deploy-firestore-indexes.mjs"
    ) {
      continue;
    }
    targets.hosting = true;
  }
  if (targets["functions-default"]) targets.indexes = true;
  return targets;
}

function gitChangedFiles(baseSha, headSha) {
  const output = execFileSync("git", ["diff", "--name-only", baseSha, headSha], { encoding: "utf8" });
  return output.split("\n").map((line) => line.trim()).filter(Boolean);
}

function commitExists(sha) {
  try {
    execFileSync("git", ["cat-file", "-e", `${sha}^{commit}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function githubJson(url, token) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28"
    }
  });
  if (!response.ok) {
    throw new Error(`GitHub API ${response.status} for ${url}`);
  }
  return response.json();
}

export async function lastSuccessfulJobShas({ repo, token, workflowFile = "firebase-deploy.yml" }) {
  const found = Object.fromEntries(JOBS.map((job) => [job, null]));
  if (!repo || !token) return found;
  let page = 1;
  while (page <= 5 && JOBS.some((job) => !found[job])) {
    const runs = await githubJson(
      `https://api.github.com/repos/${repo}/actions/workflows/${workflowFile}/runs?per_page=20&page=${page}`,
      token
    );
    const workflowRuns = Array.isArray(runs.workflow_runs) ? runs.workflow_runs : [];
    if (!workflowRuns.length) break;
    for (const run of workflowRuns) {
      if (JOBS.every((job) => found[job])) break;
      const jobsPayload = await githubJson(
        `https://api.github.com/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`,
        token
      );
      for (const job of jobsPayload.jobs || []) {
        if (job.conclusion === "success" && JOBS.includes(job.name) && !found[job.name]) {
          found[job.name] = run.head_sha;
        }
      }
    }
    page += 1;
  }
  return found;
}

export function targetsFromHistory(lastSuccessByJob, headSha, options = {}) {
  const diffFiles = typeof options === "function" ? options : options.diffFiles;
  const hasCommit = typeof options === "function" ? () => true : (options.commitExists || commitExists);
  const targets = Object.fromEntries(JOBS.map((job) => [job, false]));
  for (const job of JOBS) {
    const baseSha = lastSuccessByJob[job];
    if (!baseSha || !hasCommit(baseSha)) {
      targets[job] = true;
      continue;
    }
    if (baseSha === headSha) {
      targets[job] = false;
      continue;
    }
    const files = diffFiles ? diffFiles(baseSha, headSha) : gitChangedFiles(baseSha, headSha);
    const classified = classifyChangedFiles(files);
    targets[job] = classified[job] === true;
  }
  if (targets["functions-default"]) targets.indexes = true;
  return targets;
}

function writeOutputs(targets) {
  const lines = JOBS.map((job) => `${job}=${targets[job] ? "true" : "false"}`);
  const text = lines.join("\n") + "\n";
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text);
  process.stdout.write(text);
}

async function main() {
  const eventName = process.env.GITHUB_EVENT_NAME || "";
  const headSha = process.env.GITHUB_SHA || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (eventName === "workflow_dispatch") {
    writeOutputs(Object.fromEntries(JOBS.map((job) => [job, true])));
    return;
  }
  const lastSuccessByJob = await lastSuccessfulJobShas({
    repo: process.env.GITHUB_REPOSITORY,
    token: process.env.GITHUB_TOKEN
  });
  const missingAll = JOBS.every((job) => !lastSuccessByJob[job]);
  if (missingAll) {
    writeOutputs(Object.fromEntries(JOBS.map((job) => [job, true])));
    return;
  }
  writeOutputs(targetsFromHistory(lastSuccessByJob, headSha));
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith("detect-firebase-deploy-targets.mjs");
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
