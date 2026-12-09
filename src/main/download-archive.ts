import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Writes the archive to `archive` and returns its SHA-256. A larger or failed answer rejects with `failed`. */
export async function downloadArchive(options: {
  url: string;
  archive: string;
  failed: string;
  signal: AbortSignal;
  fetch: Fetch;
}): Promise<string> {
  const { failed, signal } = options;
  const response = await options.fetch(options.url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
  });
  if (!response.ok || !response.body) throw new Error(failed);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_ARCHIVE_BYTES) throw new Error(failed);
  const hash = createHash("sha256");
  const reader = response.body.getReader();
  let size = 0;
  await pipeline(
    async function* () {
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) return;
          size += chunk.value.byteLength;
          if (size > MAX_ARCHIVE_BYTES) throw new Error(failed);
          hash.update(chunk.value);
          yield chunk.value;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    },
    createWriteStream(options.archive, { mode: 0o600 }),
    { signal },
  );
  return hash.digest("hex");
}
