#!/usr/bin/env node
/**
 * Rewrite card_vectors.json?v=... to the current file hash so a long-lived
 * Cache-Control cannot keep serving an old index after the file changes.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const FILES = ["ai-search.js", "js/app-main.js", "index.html"];
const PATTERN = /card_vectors\.json\?v=[A-Za-z0-9._-]+/g;

export function cardVectorsVersion(buffer) {
  return createHash("sha256").update(buffer).digest("hex").slice(0, 16);
}

export function stampCardVectorVersions(root = ".") {
  const version = cardVectorsVersion(readFileSync(`${root}/card_vectors.json`));
  const changed = [];
  for (const file of FILES) {
    const path = `${root}/${file}`;
    const before = readFileSync(path, "utf8");
    const after = before.replace(PATTERN, `card_vectors.json?v=${version}`);
    if (after !== before) {
      writeFileSync(path, after);
      changed.push(file);
    }
  }
  return { version, changed };
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith("stamp-card-vectors-version.mjs");
if (invokedDirectly) {
  const result = stampCardVectorVersions(process.cwd());
  process.stdout.write(`card_vectors.json version ${result.version}\n`);
  if (result.changed.length) process.stdout.write(`updated ${result.changed.join(", ")}\n`);
}
