import { readFileSync, writeFileSync } from "node:fs";

/** Keep Tailwind v4 tokens inside .glass-ui. @property cannot be scoped, so it is removed. */
export function scopeGlassCss(css) {
  if (!css.includes("@layer properties{") || !css.includes("@layer theme{") || !css.includes("@layer utilities{")) {
    throw new Error("glass-ui.css is missing expected Tailwind layers");
  }

  const universal = "*,:before,:after,::backdrop{";
  if (!css.includes(universal)) throw new Error("universal properties selector missing");
  css = css.replace(
    universal,
    ":where(.glass-ui),:where(.glass-ui) *,:where(.glass-ui) :before,:where(.glass-ui) :after,:where(.glass-ui) ::backdrop{"
  );

  const themeSel = "@layer theme{:root,:host{";
  if (!css.includes(themeSel)) throw new Error("theme :root selector missing");
  css = css.replace(themeSel, "@layer theme{.glass-ui{");

  const utilitiesMark = "@layer utilities{";
  const utilitiesStart = css.indexOf(utilitiesMark);
  const utilitiesEnd = findClose(css, utilitiesStart + "@layer utilities".length);
  css = css.slice(0, utilitiesStart + utilitiesMark.length) + ":where(.glass-ui){" + css.slice(utilitiesStart + utilitiesMark.length, utilitiesEnd) + "}" + css.slice(utilitiesEnd);

  const propStart = css.indexOf("@property");
  const hidden = ".glass-ui-original-hidden";
  const hiddenAt = css.indexOf(hidden);
  if (propStart < 0 || hiddenAt < 0 || propStart > hiddenAt) throw new Error("@property block not found");
  css = css.slice(0, propStart) + css.slice(hiddenAt);
  if (css.includes("@property")) throw new Error("@property rules still present");
  return css;
}

function findClose(css, openBrace) {
  if (css[openBrace] !== "{") throw new Error("expected { at " + openBrace + " got " + JSON.stringify(css.slice(openBrace, openBrace + 20)));
  let depth = 0;
  for (let i = openBrace; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error("unbalanced CSS");
}

if (process.argv[1] && process.argv[1].endsWith("scope-css.mjs")) {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node scope-css.mjs dist-glass/glass-ui.css");
  writeFileSync(file, scopeGlassCss(readFileSync(file, "utf8")));
}
