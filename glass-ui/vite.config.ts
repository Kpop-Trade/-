import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { readFileSync, writeFileSync } from "node:fs";
import { scopeGlassCss } from "./scope-css.mjs";

function scopeBuiltCss(): Plugin {
  return {
    name: "scope-glass-ui-css",
    apply: "build",
    closeBundle() {
      const file = path.resolve(__dirname, "../dist-glass/glass-ui.css");
      writeFileSync(file, scopeGlassCss(readFileSync(file, "utf8")));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), scopeBuiltCss()],
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
  build: {
    outDir: "../dist-glass",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        entryFileNames: "glass-ui.js",
        assetFileNames: "glass-ui.[ext]",
      },
    },
  },
});
