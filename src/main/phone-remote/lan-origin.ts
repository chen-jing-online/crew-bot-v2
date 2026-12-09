import { networkInterfaces } from "node:os";

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateOrLoopbackIpv4(host: string): boolean {
  const match = IPV4_PATTERN.exec(host);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (host === "localhost" || host === "::1" || host.endsWith(".local") || host.endsWith(".ts.net")) {
    return true;
  }
  if (isPrivateOrLoopbackIpv4(host)) return true;
  if (host.includes(":")) {
    const firstSegment = Number.parseInt(host.split(":")[0] ?? "", 16);
    if (Number.isFinite(firstSegment)) {
      return (firstSegment & 0xffc0) === 0xfe80 || (firstSegment & 0xfe00) === 0xfc00;
    }
  }
  return false;
}

/**
 * Picks the most suitable LAN IPv4 address for phones on the same Wi-Fi/subnet,
 * preferring RFC1918 addresses (`192.168.*`, `10.*`, `172.16-31.*`) and falling back to `127.0.0.1`.
 */
export function detectLanAddress(): string {
  const interfaces = networkInterfaces();
  const candidates: Array<{ address: string; priority: number }> = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal || entry.family !== "IPv4") continue;
      if (entry.address.startsWith("192.168.")) {
        candidates.push({ address: entry.address, priority: 1 });
      } else if (entry.address.startsWith("10.")) {
        candidates.push({ address: entry.address, priority: 2 });
      } else if (isPrivateOrLoopbackIpv4(entry.address) && !entry.address.startsWith("169.254.")) {
        candidates.push({ address: entry.address, priority: 3 });
      }
    }
  }
  candidates.sort((left, right) => left.priority - right.priority);
  return candidates[0]?.address ?? "127.0.0.1";
}

/**
 * Validates the HTTP `Origin` header on LAN requests to block DNS Rebinding and cross-site attacks.
 * Allows requests with no `Origin`, private/LAN/localhost origins, and the explicitly configured PWA origin.
 */
export function isAllowedLanOrigin(originHeader: string | undefined, configuredPwaBaseUrl: string | null): boolean {
  if (originHeader === undefined || originHeader === "") return true;
  if (originHeader === "null") return false;
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (isPrivateOrLoopbackHost(parsed.hostname)) return true;

  if (configuredPwaBaseUrl) {
    try {
      const allowedPwa = new URL(configuredPwaBaseUrl);
      if (parsed.origin === allowedPwa.origin) return true;
    } catch {
      // Ignore malformed configured URL.
    }
  }
  return false;
}
