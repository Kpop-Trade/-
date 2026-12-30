#!/usr/bin/env node
/**
 * Deploy Firestore composite indexes and wait until they are READY.
 * Does not pass --force, so indexes that exist only in production are kept.
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const PROJECT = process.env.FIREBASE_PROJECT || "illit-7ecd4";
const INDEX_FILE = process.env.FIRESTORE_INDEX_FILE || "firestore.indexes.json";
const TIMEOUT_MS = Number(process.env.FIRESTORE_INDEX_WAIT_MS || 20 * 60 * 1000);

function loadServiceAccount() {
  const path = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!path) throw new Error("GOOGLE_APPLICATION_CREDENTIALS is missing");
  return JSON.parse(readFileSync(path, "utf8"));
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

async function accessToken(account) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claim}`);
  const jwt = `${header}.${claim}.${signer.sign(account.private_key, "base64url")}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });
  if (!response.ok) throw new Error(`token request failed: ${response.status}`);
  const payload = await response.json();
  if (!payload.access_token) throw new Error("token response missing access_token");
  return payload.access_token;
}

function indexKey(index) {
  const fields = (index.fields || [])
    .filter((field) => field.fieldPath !== "__name__")
    .map((field) => `${field.fieldPath}:${field.order || field.arrayConfig || ""}`)
    .join(",");
  return `${index.collectionGroup || index.name}|${index.queryScope || "COLLECTION"}|${fields}`;
}

function requiredIndexes() {
  const parsed = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
  return (parsed.indexes || []).map((index) => ({
    collectionGroup: index.collectionGroup,
    queryScope: index.queryScope || "COLLECTION",
    fields: index.fields || []
  }));
}

async function listIndexes(token) {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/collectionGroups/-/indexes`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`list indexes failed: ${response.status} ${await response.text()}`);
  const payload = await response.json();
  return payload.indexes || [];
}

function remoteKey(index) {
  const collectionGroup = String(index.name || "").split("/collectionGroups/")[1]?.split("/")[0] || "";
  return indexKey({
    collectionGroup,
    queryScope: index.queryScope,
    fields: index.fields || []
  });
}

async function waitUntilReady(token) {
  const required = requiredIndexes();
  const started = Date.now();
  while (Date.now() - started < TIMEOUT_MS) {
    const remote = await listIndexes(token);
    const byKey = new Map(remote.map((index) => [remoteKey(index), index]));
    const pending = [];
    for (const index of required) {
      const found = byKey.get(indexKey(index));
      if (!found || found.state !== "READY") pending.push(indexKey(index) + ":" + (found?.state || "MISSING"));
    }
    if (!pending.length) {
      console.log(`All ${required.length} Firestore indexes are READY`);
      return;
    }
    console.log(`Waiting for indexes: ${pending.join(", ")}`);
    await new Promise((resolve) => setTimeout(resolve, 15000));
  }
  throw new Error("Timed out waiting for Firestore indexes to become READY");
}

async function main() {
  const deploy = spawnSync(
    "npx",
    ["--yes", "firebase-tools@13", "deploy", "--only", "firestore:indexes", "--project", PROJECT, "--non-interactive"],
    { stdio: "inherit" }
  );
  if (deploy.status !== 0) process.exit(deploy.status || 1);
  const token = await accessToken(loadServiceAccount());
  await waitUntilReady(token);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
