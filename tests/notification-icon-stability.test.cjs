const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const appMain = fs.readFileSync(path.join(root, "js/app-main.js"), "utf8");
const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("notification icons stay still and are not lazy-reloaded", () => {
  const renderStart = appMain.indexOf("function renderNotificationsList()");
  const renderEnd = appMain.indexOf("async function markOneNotificationRead");
  const render = appMain.slice(renderStart, renderEnd);
  assert.match(render, /data-notif-id/);
  assert.match(appMain, /function notificationStableId/);
  assert.doesNotMatch(render, /loading="lazy"/);
  assert.doesNotMatch(render, /animate-pulse|animate-ping|animate-bounce/);
  assert.doesNotMatch(render, /Math\.random\(|Date\.now\(\)/);
  assert.match(render, /syncNotificationIcon/);
  assert.match(styles, /\.notification-icon-wrap,\s*\.notification-unread-dot,\s*\.notification-type-badge \{\s*animation: none;/);
});

test("fallback notification markup keeps a stable notification id", () => {
  assert.match(indexHtml, /data-notif-id="\$\{escapeHtml\(id\)\}"/);
  assert.match(indexHtml, /el\.dataset\.renderSignature !== nextHtml/);
});
