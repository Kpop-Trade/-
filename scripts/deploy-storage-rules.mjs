#!/usr/bin/env node
/**
 * Deploy storage.rules to the app bucket without firebase-tools.
 * firebase-tools 13 looks up the default Storage bucket and fails when the
 * deploy service account lacks firebasestorage.defaultBucket.get.
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const projectId = process.env.FIREBASE_PROJECT || "illit-7ecd4";
const bucket = process.env.FIREBASE_STORAGE_BUCKET || "illit-7ecd4.firebasestorage.app";
const rulesPath = resolve(process.env.FIREBASE_STORAGE_RULES || "storage.rules");
const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

async function accessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64url(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/firebase",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }))}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const assertion = `${unsigned}.${signer.sign(serviceAccount.private_key, "base64url")}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    fail(`Google OAuth token request failed (${response.status}): ${body.error || "unknown"} ${body.error_description || ""}`.trim());
  }
  return body.access_token;
}

async function rulesRequest(token, method, url, payload) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: payload ? JSON.stringify(payload) : undefined
  });
  const text = await response.text();
  let body = {};
  try { body = text ? JSON.parse(text) : {}; } catch (_) { body = { raw: text }; }
  return { ok: response.ok, status: response.status, body };
}

if (!credentialsPath) fail("GOOGLE_APPLICATION_CREDENTIALS is missing");

const serviceAccount = JSON.parse(readFileSync(credentialsPath, "utf8"));
if (!serviceAccount.client_email || !serviceAccount.private_key) {
  fail("Service account JSON is missing client_email or private_key");
}

const rules = readFileSync(rulesPath, "utf8");
if (!rules.includes("service firebase.storage")) {
  fail(`${rulesPath} is not a Firebase Storage rules file`);
}

const token = await accessToken(serviceAccount);
const ruleset = await rulesRequest(
  token,
  "POST",
  `https://firebaserules.googleapis.com/v1/projects/${projectId}/rulesets`,
  { source: { files: [{ name: "storage.rules", content: rules }] } }
);
if (!ruleset.ok || !ruleset.body.name) {
  fail(`Could not create Storage ruleset (${ruleset.status}): ${JSON.stringify(ruleset.body)}`);
}

const releaseName = `projects/${projectId}/releases/firebase.storage/${bucket}`;
const releaseUrl = `https://firebaserules.googleapis.com/v1/${releaseName}`;
const current = await rulesRequest(token, "GET", releaseUrl);
let released;
if (current.status === 404) {
  released = await rulesRequest(
    token,
    "POST",
    `https://firebaserules.googleapis.com/v1/projects/${projectId}/releases`,
    { name: releaseName, rulesetName: ruleset.body.name }
  );
} else if (current.ok) {
  released = await rulesRequest(
    token,
    "PATCH",
    `${releaseUrl}?updateMask=rulesetName`,
    { release: { name: releaseName, rulesetName: ruleset.body.name }, updateMask: "rulesetName" }
  );
} else {
  fail(`Could not read Storage rules release (${current.status}): ${JSON.stringify(current.body)}`);
}

if (!released.ok) {
  fail(`Could not release Storage rules (${released.status}): ${JSON.stringify(released.body)}`);
}

console.log(`Released ${ruleset.body.name} to ${releaseName}`);
