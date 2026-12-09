import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, extname, join, relative, resolve, sep } from "node:path";

/** Strict CSP for hosted web-client static files (blocks inline scripts, framing, plugins, and base-uri hijacking). */
export const WEB_CLIENT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' wss: https:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

/** Mandatory security headers attached to every hosted static web-client response. */
export const WEB_CLIENT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": WEB_CLIENT_CSP,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

const NO_CACHE_BASENAMES: ReadonlySet<string> = new Set([
  "index.html",
  "sw.js",
  "manifest.webmanifest",
  "theme-init.js",
]);

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

function isReservedRelayRoute(pathname: string): boolean {
  return pathname === "/v1" || pathname.startsWith("/v1/") || pathname === "/api" || pathname.startsWith("/api/");
}

/** Resolves the HTTP `Cache-Control` directive for a hosted static web-client file. */
export function cacheControlForWebClientAsset(
  rootDir: string,
  filePath: string,
  isFallbackIndex: boolean,
): "no-cache" | "public, max-age=31536000, immutable" | "public, max-age=3600" {
  const ext = extname(filePath).toLowerCase();
  const name = basename(filePath).toLowerCase();
  if (isFallbackIndex || NO_CACHE_BASENAMES.has(name) || ext === ".webmanifest") {
    return "no-cache";
  }
  const relPosix = relative(resolve(rootDir), resolve(filePath)).replaceAll("\\", "/");
  if (relPosix.startsWith("assets/")) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=3600";
}

/**
 * Serves built web-client (`mobile-pwa`) static files with SPA fallback to `index.html`,
 * strict CSP / anti-clickjacking / referrer hardening, and asset-aware cache headers.
 */
export async function serveStaticWebClient(
  request: IncomingMessage,
  response: ServerResponse,
  rootDir: string,
  pathname: string,
): Promise<boolean> {
  const method = (request.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  if (isReservedRelayRoute(pathname)) return false;

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decodedPath.includes("\0")) return false;

  const normalizedRoot = resolve(rootDir);
  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
  const candidate = resolve(normalizedRoot, relativePath);
  if (candidate !== normalizedRoot && !candidate.startsWith(`${normalizedRoot}${sep}`)) {
    const body = JSON.stringify({ error: "forbidden" });
    response.writeHead(403, {
      ...WEB_CLIENT_SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
      "content-length": String(Buffer.byteLength(body)),
      "cache-control": "no-store",
    });
    if (method === "HEAD") response.end();
    else response.end(body);
    return true;
  }

  let filePath = candidate;
  let isFallbackIndex = false;
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    const hasExtension = extname(relativePath).length > 0;
    if (hasExtension) return false;
    filePath = join(normalizedRoot, "index.html");
    isFallbackIndex = true;
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) return false;
  }

  const content = await readFile(filePath);
  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
  const cacheControl = cacheControlForWebClientAsset(normalizedRoot, filePath, isFallbackIndex);

  response.writeHead(200, {
    ...WEB_CLIENT_SECURITY_HEADERS,
    "content-type": contentType,
    "content-length": String(content.byteLength),
    "cache-control": cacheControl,
  });
  if (method === "HEAD") {
    response.end();
  } else {
    response.end(content);
  }
  return true;
}
