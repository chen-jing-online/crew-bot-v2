import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import solidPlugin from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import { lazyLanguageCatalogs } from "./packages/i18n/src/vite-plugin";

const KNOWLEDGE_HOST_SUFFIX = "?knowledge-host.ts";

function normalizeFileId(id: string): string {
  return id.replace(/\\/g, "/");
}

function stripKnowledgeHostSuffix(id: string): string {
  return id.endsWith(KNOWLEDGE_HOST_SUFFIX) ? id.slice(0, -KNOWLEDGE_HOST_SUFFIX.length) : id;
}

/**
 * Keeps `knowledge-host.js` completely self-contained without sharing `./chunks/*` modules with
 * `index.js`, so `onlyLoadAppFromAsar: true` with `asarUnpack: out/main/knowledge-host.js` never
 * fails resolving chunks across the ASAR boundary.
 */
function isolateKnowledgeHostBundle() {
  const entrySuffix = "/src/backend/knowledge/knowledge-host.ts";
  return {
    name: "isolate-knowledge-host-bundle",
    enforce: "pre" as const,
    async resolveId(
      this: {
        resolve: (
          source: string,
          importer?: string,
          options?: { skipSelf?: boolean },
        ) => Promise<{ id: string } | null>;
      },
      source: string,
      importer?: string,
    ) {
      if (!importer || (!source.startsWith(".") && !source.startsWith("@crewbot/"))) return null;
      const importerNorm = normalizeFileId(importer);
      const isHostImporter = importerNorm.endsWith(entrySuffix) || importerNorm.endsWith(KNOWLEDGE_HOST_SUFFIX);
      if (!isHostImporter) return null;
      const cleanImporter = stripKnowledgeHostSuffix(importer);
      const resolved = await this.resolve(source, cleanImporter, { skipSelf: true });
      if (!resolved) return null;
      const cleanTarget = stripKnowledgeHostSuffix(resolved.id);
      if (!cleanTarget.endsWith(".ts") || cleanTarget.endsWith(".d.ts")) return null;
      return `${cleanTarget}${KNOWLEDGE_HOST_SUFFIX}`;
    },
    load(id: string) {
      if (!id.endsWith(KNOWLEDGE_HOST_SUFFIX)) return null;
      return readFileSync(stripKnowledgeHostSuffix(id), "utf8");
    },
  };
}

const rendererPort = readRendererPort(process.env.CREWBOT_DEV_RENDERER_PORT);

export default defineConfig({
  main: {
    // The account service of the school beta build, empty for a build that signs in locally.
    define: { __SCHOOL_AUTH_API_URL__: JSON.stringify(process.env.SCHOOL_AUTH_API_URL?.trim() ?? "") },
    // Workspace sources ship as TypeScript and must be bundled for the packaged app.
    plugins: [
      isolateKnowledgeHostBundle(),
      externalizeDepsPlugin({
        exclude: [
          "@crewbot/brand",
          "@crewbot/contracts",
          "@crewbot/i18n",
          "@crewbot/logging",
          "@crewbot/phone-e2e",
          "@crewbot/team-client",
          "@crewbot/telemetry",
          "@crewbot/user-errors",
        ],
      }),
    ],
    build: {
      rollupOptions: {
        input: {
          // The entry (`main` in package.json). It loads `index` and reports a damaged installation.
          start: resolve("src/main/start.ts"),
          index: resolve("src/main/index.ts"),
          // The database host is its own process. Only node:* and the installed Effect package
          // are runtime imports; the unpacked host must not load the main process bundle.
          "agent-database-host": resolve("src/backend/agent-data/agent-database-host.ts"),
          // Knowledge host runs PDF/OOXML parsing, OCR, chunking, hybrid search, and kb.db indexing off main.
          "knowledge-host": resolve("src/backend/knowledge/knowledge-host.ts"),
          // The voice hosts are their own processes too. They import only node:* and load the
          // sherpa-onnx addon by path.
          "voice-transcription-host": resolve("src/main/voice-transcription-host.ts"),
          "voice-speech-host": resolve("src/main/voice-speech-host.ts"),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ["@crewbot/contracts"] })],
    build: {
      rollupOptions: {
        input: {
          index: resolve("src/preload/index.ts"),
          teamWebrtc: resolve("src/preload/team-webrtc.ts"),
          browserPage: resolve("src/preload/browser-page.ts"),
        },
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    // The Solid Performance panel tracks record each effect run under `vite dev`, and make a send
    // in a chat drop frames that the built app does not drop. Set this to true for a trace.
    plugins: [solidPlugin({ performanceTracks: false }), tailwindcss({ optimize: false }), lazyLanguageCatalogs()],
    optimizeDeps: {
      // bloub finds its plush images with `new URL(..., import.meta.url)`. A pre-bundle moves the
      // code away from the images, so Vite serves the package as it is.
      exclude: ["@norbert_bodziony/bloub", "@norbert_bodziony/bloub/plush"],
    },
    resolve: {
      dedupe: ["solid-js", "@solidjs/web"],
    },
    ...(rendererPort ? { server: { port: rendererPort, strictPort: true } } : {}),
    build: {
      rollupOptions: {
        input: {
          index: resolve("src/renderer/index.html"),
          helper: resolve("src/renderer/helper.html"),
          browserPip: resolve("src/renderer/browser-pip.html"),
          browserPipControls: resolve("src/renderer/browser-pip-controls.html"),
          teamWebrtc: resolve("src/renderer/team-webrtc.html"),
        },
      },
    },
  },
});

function readRendererPort(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1_024 || port > 65_535) {
    throw new Error("CREWBOT_DEV_RENDERER_PORT must be an integer from 1024 to 65535.");
  }
  return port;
}
