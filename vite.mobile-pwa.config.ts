import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import solidPlugin from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import { lazyLanguageCatalogs } from "./packages/i18n/src/vite-plugin";

const RENDERER_ROOT = resolve("src/renderer");
const MOBILE_ICONS_DIR = resolve(RENDERER_ROOT, "mobile-icons");
const MOBILE_MANIFEST_PATH = resolve(RENDERER_ROOT, "manifest.webmanifest");
const THEME_INIT_PATH = resolve(RENDERER_ROOT, "public/theme-init.js");

function mobilePwaAssetsPlugin(): Plugin {
  return {
    name: "crewbot-mobile-pwa-assets",
    enforce: "post",
    generateBundle(_options, bundle) {
      const iconFiles = readdirSync(MOBILE_ICONS_DIR);
      const hashedReplacements = new Map<string, string>();

      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== "asset") continue;
        if (/^assets\/manifest-[A-Za-z0-9_-]+\.webmanifest$/u.test(fileName)) {
          hashedReplacements.set(`./${fileName}`, "./manifest.webmanifest");
          delete bundle[fileName];
          continue;
        }
        if (/^assets\/theme-init-[A-Za-z0-9_-]+\.js$/u.test(fileName)) {
          hashedReplacements.set(`./${fileName}`, "./theme-init.js");
          delete bundle[fileName];
          continue;
        }
        for (const icon of iconFiles) {
          const dot = icon.lastIndexOf(".");
          const stem = dot > 0 ? icon.slice(0, dot) : icon;
          const ext = dot > 0 ? icon.slice(dot) : "";
          const escapedStem = stem.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
          const escapedExt = ext.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
          if (new RegExp(`^assets/${escapedStem}-[A-Za-z0-9_-]+${escapedExt}$`, "u").test(fileName)) {
            hashedReplacements.set(`./${fileName}`, `./mobile-icons/${icon}`);
            delete bundle[fileName];
            break;
          }
        }
      }

      if (!("manifest.webmanifest" in bundle)) {
        this.emitFile({
          type: "asset",
          fileName: "manifest.webmanifest",
          source: readFileSync(MOBILE_MANIFEST_PATH, "utf8"),
        });
      }
      if (existsSync(THEME_INIT_PATH) && !("theme-init.js" in bundle)) {
        this.emitFile({
          type: "asset",
          fileName: "theme-init.js",
          source: readFileSync(THEME_INIT_PATH, "utf8"),
        });
      }
      for (const icon of iconFiles) {
        const outPath = `mobile-icons/${icon}`;
        if (outPath in bundle) continue;
        this.emitFile({
          type: "asset",
          fileName: outPath,
          source: readFileSync(resolve(MOBILE_ICONS_DIR, icon)),
        });
      }

      const entry = bundle["mobile.html"];
      if (entry?.type !== "asset") return;
      let html = typeof entry.source === "string" ? entry.source : new TextDecoder().decode(entry.source);
      for (const [from, to] of hashedReplacements) {
        html = html.replaceAll(from, to);
      }
      this.emitFile({ type: "asset", fileName: "index.html", source: html });
      delete bundle["mobile.html"];
    },
  };
}

export default defineConfig({
  root: RENDERER_ROOT,
  publicDir: false,
  base: "./",
  plugins: [
    solidPlugin({ performanceTracks: false }),
    tailwindcss({ optimize: false }),
    lazyLanguageCatalogs(),
    mobilePwaAssetsPlugin(),
  ],
  resolve: {
    dedupe: ["solid-js", "@solidjs/web"],
  },
  build: {
    outDir: resolve("out/mobile-pwa"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        mobile: resolve(RENDERER_ROOT, "mobile.html"),
        sw: resolve(RENDERER_ROOT, "src/features/phone-pwa/sw.ts"),
      },
      output: {
        entryFileNames: (chunkInfo) => (chunkInfo.name === "sw" ? "sw.js" : "assets/[name]-[hash].js"),
      },
    },
  },
});
