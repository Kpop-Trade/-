#!/usr/bin/env node
/**
 * Keep Firebase Hosting preview channels under the project quota (50).
 * Closed or merged PR channels are removed first. If the site is still full,
 * the oldest remaining preview channels are removed until a new deploy can start.
 */
import { execFileSync } from "node:child_process";

const CHANNEL_LIMIT = 50;
const KEEP_FREE_SLOTS = 1;
const project = process.env.FIREBASE_PROJECT || "illit-7ecd4";
const currentPr = Number(process.env.CURRENT_PR || 0);
const onlyPr = Number(process.env.ONLY_PR || 0);

function run(command, args) {
  return execFileSync(command, args, { encoding: "utf8" });
}

function channelId(channel) {
  const name = String(channel?.name || channel?.channelId || "");
  return name.split("/").pop();
}

function prNumber(id) {
  const match = /^pr(\d+)(?:-|$)/.exec(id);
  return match ? Number(match[1]) : null;
}

function loadChannels() {
  const raw = run("npx", [
    "--yes",
    "firebase-tools@13",
    "hosting:channel:list",
    "--project",
    project,
    "--json",
  ]);
  const parsed = JSON.parse(raw);
  const channels = parsed?.result?.channels || parsed?.channels || [];
  return channels
    .map((channel) => ({
      id: channelId(channel),
      expireTime: channel.expireTime || channel.expire_time || "",
      pr: prNumber(channelId(channel) || ""),
    }))
    .filter((channel) => channel.id && channel.id !== "live");
}

function openPullRequests() {
  const raw = run("gh", ["pr", "list", "--state", "open", "--json", "number", "--limit", "200"]);
  return new Set(JSON.parse(raw).map((pr) => Number(pr.number)));
}

function deleteChannel(id) {
  console.log(`Deleting preview channel ${id}`);
  run("npx", [
    "--yes",
    "firebase-tools@13",
    "hosting:channel:delete",
    id,
    "--project",
    project,
    "--force",
    "--non-interactive",
  ]);
}

const channels = loadChannels();
const open = onlyPr ? new Set() : openPullRequests();
const deleted = new Set();

for (const channel of channels) {
  if (!channel.pr) continue;
  if (onlyPr && channel.pr !== onlyPr) continue;
  if (!onlyPr && (channel.pr === currentPr || open.has(channel.pr))) continue;
  deleteChannel(channel.id);
  deleted.add(channel.id);
}

if (!onlyPr) {
  const remaining = channels
    .filter((channel) => !deleted.has(channel.id))
    .sort((a, b) => String(a.expireTime).localeCompare(String(b.expireTime)));
  const maxKeep = CHANNEL_LIMIT - KEEP_FREE_SLOTS;
  while (remaining.length > maxKeep) {
    const oldest = remaining.find((channel) => channel.pr !== currentPr) || remaining[0];
    if (!oldest) break;
    deleteChannel(oldest.id);
    deleted.add(oldest.id);
    remaining.splice(remaining.indexOf(oldest), 1);
  }
  console.log(`Preview channels kept: ${remaining.length}; deleted: ${deleted.size}`);
} else {
  console.log(`Closed PR ${onlyPr}: deleted ${deleted.size} preview channel(s)`);
}
