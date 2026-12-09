import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDynamicRecord, isNumber, isString } from "@crewbot/contracts/runtime-values";
import { parse as parseYaml } from "yaml";
import { DEFAULT_SELF_HOSTED_WIN_UPDATE_URL, validateSelfHostedUpdateUrl } from "../src/main/self-hosted-update";

export const DEFAULT_PUBLISH_HOST = "root@115.29.142.121";
export const DEFAULT_REMOTE_DIR = "/var/www/crew-bot-updates/win";

export interface PublishWinUpdateOptions {
  readonly upload: boolean;
  readonly dryRun: boolean;
  readonly help: boolean;
  readonly keyPath: string | null;
  readonly host: string;
  readonly remoteDir: string;
  readonly url: string;
  readonly distDir: string;
  readonly packageJsonPath: string;
}

export interface VerifiedWindowsUpdateArtifacts {
  readonly version: string;
  readonly exeFileName: string;
  readonly blockmapFileName: string;
  readonly latestYmlPath: string;
  readonly exePath: string;
  readonly blockmapPath: string;
  readonly sha512: string;
  readonly size: number;
}

function writeLine(stream: NodeJS.WriteStream, text = ""): void {
  stream.write(`${text}\n`);
}

function quotePosixSingle(value: string): string {
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

function readNextArg(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return value;
}

export function parsePublishArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): PublishWinUpdateOptions {
  let upload = false;
  let dryRun = false;
  let help = false;
  let keyPath: string | null = env.CREWBOT_DEPLOY_SSH_KEY?.trim() || null;
  let host = DEFAULT_PUBLISH_HOST;
  let remoteDir = DEFAULT_REMOTE_DIR;
  let url = DEFAULT_SELF_HOSTED_WIN_UPDATE_URL;
  let distDir = resolve("dist");
  let packageJsonPath = resolve("package.json");

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--upload") {
      upload = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--key") {
      keyPath = readNextArg(argv, index, "--key").trim() || null;
      index += 1;
    } else if (arg === "--host") {
      host = readNextArg(argv, index, "--host").trim();
      index += 1;
    } else if (arg === "--remote-dir") {
      remoteDir = readNextArg(argv, index, "--remote-dir").trim().replace(/\/+$/u, "");
      index += 1;
    } else if (arg === "--url") {
      url = readNextArg(argv, index, "--url").trim();
      index += 1;
    } else if (arg === "--dist") {
      distDir = resolve(readNextArg(argv, index, "--dist"));
      index += 1;
    } else if (arg === "--package-json") {
      packageJsonPath = resolve(readNextArg(argv, index, "--package-json"));
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const validatedUrl = validateSelfHostedUpdateUrl(url, env);
  if (validatedUrl === null) {
    throw new Error(`Invalid or disallowed self-hosted update URL: ${url}`);
  }
  if (!host) throw new Error("SSH host must not be empty.");
  if (!remoteDir.startsWith("/")) throw new Error(`Remote directory must be an absolute POSIX path: ${remoteDir}`);

  return {
    upload: upload && !dryRun,
    dryRun: dryRun || !upload,
    help,
    keyPath,
    host,
    remoteDir,
    url: validatedUrl,
    distDir,
    packageJsonPath,
  };
}

async function computeFileSha512Base64(filePath: string): Promise<string> {
  return new Promise<string>((resolveHash, rejectHash) => {
    const hash = createHash("sha512");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => {
      hash.update(chunk);
    });
    stream.on("error", rejectHash);
    stream.on("end", () => {
      resolveHash(hash.digest("base64"));
    });
  });
}

export async function verifyWindowsUpdateArtifacts(options: {
  readonly packageJsonPath: string;
  readonly distDir: string;
}): Promise<VerifiedWindowsUpdateArtifacts> {
  const rawPackageJson = JSON.parse(await readFile(options.packageJsonPath, "utf8"));
  if (!isDynamicRecord(rawPackageJson) || !isString(rawPackageJson.version) || !rawPackageJson.version.trim()) {
    throw new Error(`Invalid package.json version at ${options.packageJsonPath}`);
  }
  const version = rawPackageJson.version.trim();
  const exeFileName = `crew-bot-${version}-x64.exe`;
  const blockmapFileName = `${exeFileName}.blockmap`;
  const latestYmlPath = join(options.distDir, "latest.yml");
  const exePath = join(options.distDir, exeFileName);
  const blockmapPath = join(options.distDir, blockmapFileName);

  for (const requiredPath of [latestYmlPath, exePath, blockmapPath]) {
    try {
      await access(requiredPath);
    } catch {
      throw new Error(`Missing required Windows update artifact: ${requiredPath}`);
    }
  }

  const latestRaw = await readFile(latestYmlPath, "utf8");
  const latestParsed = parseYaml(latestRaw);
  if (!isDynamicRecord(latestParsed)) {
    throw new Error(`latest.yml is not a valid YAML object: ${latestYmlPath}`);
  }
  if (latestParsed.version !== version) {
    throw new Error(`latest.yml version mismatch: got ${String(latestParsed.version)}, expected ${version}`);
  }
  if (latestParsed.path !== undefined && latestParsed.path !== exeFileName) {
    throw new Error(`latest.yml path mismatch: got ${String(latestParsed.path)}, expected ${exeFileName}`);
  }

  const [exeStat, computedSha512] = await Promise.all([stat(exePath), computeFileSha512Base64(exePath)]);
  const actualSize = exeStat.size;

  if (!isString(latestParsed.sha512) || latestParsed.sha512 !== computedSha512) {
    throw new Error(`latest.yml top-level sha512 mismatch for ${exeFileName}.`);
  }

  if (!Array.isArray(latestParsed.files) || latestParsed.files.length === 0) {
    throw new Error("latest.yml must contain a non-empty files array.");
  }
  const matchedEntry = latestParsed.files.find((entry) => isDynamicRecord(entry) && entry.url === exeFileName);
  if (!isDynamicRecord(matchedEntry)) {
    throw new Error(`latest.yml files[] does not contain an entry for ${exeFileName}.`);
  }
  if (!isString(matchedEntry.sha512) || matchedEntry.sha512 !== computedSha512) {
    throw new Error(`latest.yml files[] sha512 mismatch for ${exeFileName}.`);
  }
  if (!isNumber(matchedEntry.size) || matchedEntry.size !== actualSize) {
    throw new Error(
      `latest.yml files[] size mismatch for ${exeFileName}: got ${String(matchedEntry.size)}, actual ${actualSize}`,
    );
  }

  return {
    version,
    exeFileName,
    blockmapFileName,
    latestYmlPath,
    exePath,
    blockmapPath,
    sha512: computedSha512,
    size: actualSize,
  };
}

export function formatManualUploadCommands(
  artifacts: VerifiedWindowsUpdateArtifacts,
  options: Pick<PublishWinUpdateOptions, "host" | "remoteDir" | "keyPath" | "url">,
): readonly string[] {
  const keyArg = options.keyPath ? options.keyPath : "<path-to-ssh-private-key.pem>";
  const remoteExe = `${options.remoteDir}/${artifacts.exeFileName}`;
  const remoteBlockmap = `${options.remoteDir}/${artifacts.blockmapFileName}`;
  const remoteLatestTmp = `${options.remoteDir}/latest.yml.tmp`;
  const remoteLatest = `${options.remoteDir}/latest.yml`;
  return [
    `scp -i "${keyArg}" "${artifacts.exePath}" "${artifacts.blockmapPath}" ${options.host}:${options.remoteDir}/`,
    `scp -i "${keyArg}" "${artifacts.latestYmlPath}" ${options.host}:${remoteLatestTmp}`,
    `ssh -i "${keyArg}" ${options.host} "chmod 644 ${quotePosixSingle(remoteExe)} ${quotePosixSingle(remoteBlockmap)} ${quotePosixSingle(remoteLatestTmp)} && mv -f ${quotePosixSingle(remoteLatestTmp)} ${quotePosixSingle(remoteLatest)}"`,
    `# Target feed URL: ${options.url}/`,
  ];
}

export async function verifyPublishedRemoteFeed(options: {
  readonly url: string;
  readonly expectedVersion: string;
  readonly expectedSha512: string;
  readonly exeFileName: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<{ readonly cacheControl: string; readonly contentRange: string | null }> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const latestUrl = `${options.url}/latest.yml`;
  const latestResponse = await fetchFn(latestUrl, {
    method: "GET",
    headers: { "Cache-Control": "no-cache" },
  });
  if (latestResponse.status !== 200) {
    throw new Error(`Expected HTTP 200 from ${latestUrl}, received ${latestResponse.status}.`);
  }
  const cacheControl = latestResponse.headers.get("cache-control") ?? "";
  if (!cacheControl.toLowerCase().includes("no-cache")) {
    throw new Error(`Expected Cache-Control to include no-cache for ${latestUrl}, received "${cacheControl}".`);
  }
  const latestBody = await latestResponse.text();
  const parsedLatest = parseYaml(latestBody);
  if (!isDynamicRecord(parsedLatest)) {
    throw new Error(`Remote latest.yml is not a valid YAML object at ${latestUrl}.`);
  }
  if (parsedLatest.version !== options.expectedVersion) {
    throw new Error(
      `Remote latest.yml version mismatch: got ${String(parsedLatest.version)}, expected ${options.expectedVersion}.`,
    );
  }
  if (parsedLatest.sha512 !== options.expectedSha512) {
    throw new Error(`Remote latest.yml sha512 does not match the local ${options.exeFileName} hash.`);
  }

  const exeUrl = `${options.url}/${encodeURIComponent(options.exeFileName)}`;
  const rangeResponse = await fetchFn(exeUrl, {
    method: "GET",
    headers: { Range: "bytes=0-15" },
  });
  if (rangeResponse.status !== 206) {
    throw new Error(`Expected HTTP 206 Range response from ${exeUrl}, received ${rangeResponse.status}.`);
  }
  const sampleBytes = await rangeResponse.arrayBuffer();
  if (sampleBytes.byteLength !== 16) {
    throw new Error(`Expected 16 bytes for Range bytes=0-15 from ${exeUrl}, received ${sampleBytes.byteLength}.`);
  }

  return {
    cacheControl,
    contentRange: rangeResponse.headers.get("content-range"),
  };
}

function runAtomicUpload(artifacts: VerifiedWindowsUpdateArtifacts, options: PublishWinUpdateOptions): void {
  const keyPath = options.keyPath;
  if (!keyPath) {
    throw new Error("Upload mode requires --key <pemPath> or CREWBOT_DEPLOY_SSH_KEY.");
  }

  const remoteExe = `${options.remoteDir}/${artifacts.exeFileName}`;
  const remoteBlockmap = `${options.remoteDir}/${artifacts.blockmapFileName}`;
  const remoteLatestTmp = `${options.remoteDir}/latest.yml.tmp`;
  const remoteLatest = `${options.remoteDir}/latest.yml`;

  writeLine(process.stdout, `[1/3] Uploading installer and blockmap to ${options.host}:${options.remoteDir}/ ...`);
  execFileSync(
    "scp",
    [
      "-i",
      keyPath,
      "-o",
      "StrictHostKeyChecking=accept-new",
      artifacts.exePath,
      artifacts.blockmapPath,
      `${options.host}:${options.remoteDir}/`,
    ],
    { stdio: "inherit" },
  );

  writeLine(process.stdout, `[2/3] Uploading latest.yml to temporary path ${remoteLatestTmp} ...`);
  execFileSync(
    "scp",
    [
      "-i",
      keyPath,
      "-o",
      "StrictHostKeyChecking=accept-new",
      artifacts.latestYmlPath,
      `${options.host}:${remoteLatestTmp}`,
    ],
    { stdio: "inherit" },
  );

  writeLine(process.stdout, "[3/3] Setting permissions (0644) and atomically replacing latest.yml ...");
  const remoteCommand = [
    `chmod 644 ${quotePosixSingle(remoteExe)} ${quotePosixSingle(remoteBlockmap)} ${quotePosixSingle(remoteLatestTmp)}`,
    `mv -f ${quotePosixSingle(remoteLatestTmp)} ${quotePosixSingle(remoteLatest)}`,
  ].join(" && ");
  execFileSync("ssh", ["-i", keyPath, "-o", "StrictHostKeyChecking=accept-new", options.host, remoteCommand], {
    stdio: "inherit",
  });
}

function printHelp(): void {
  writeLine(process.stdout, "Usage: bun scripts/publish-win-update.ts [options]");
  writeLine(process.stdout, "");
  writeLine(process.stdout, "Options:");
  writeLine(process.stdout, "  --dry-run                Verify dist artifacts and print upload commands (default)");
  writeLine(process.stdout, "  --upload                 Upload artifacts atomically and verify remote HTTPS feed");
  writeLine(process.stdout, "  --key <pemPath>          SSH private key path (or set CREWBOT_DEPLOY_SSH_KEY)");
  writeLine(process.stdout, `  --host <user@host>       Target SSH host (default: ${DEFAULT_PUBLISH_HOST})`);
  writeLine(process.stdout, `  --remote-dir <path>      Remote directory (default: ${DEFAULT_REMOTE_DIR})`);
  writeLine(
    process.stdout,
    `  --url <httpsUrl>         Public HTTPS feed URL (default: ${DEFAULT_SELF_HOSTED_WIN_UPDATE_URL})`,
  );
  writeLine(process.stdout, "  --dist <dir>             Local dist directory (default: dist)");
  writeLine(process.stdout, "  -h, --help               Show this help text");
}

async function main(): Promise<void> {
  const options = parsePublishArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const artifacts = await verifyWindowsUpdateArtifacts({
    packageJsonPath: options.packageJsonPath,
    distDir: options.distDir,
  });

  writeLine(process.stdout, `Verified Windows release artifacts for crew bot v${artifacts.version}:`);
  writeLine(process.stdout, `  installer : ${artifacts.exeFileName} (${artifacts.size} bytes)`);
  writeLine(process.stdout, `  blockmap  : ${artifacts.blockmapFileName}`);
  writeLine(process.stdout, `  sha512    : ${artifacts.sha512}`);
  writeLine(process.stdout, `  target URL: ${options.url}/`);

  if (!options.upload) {
    writeLine(process.stdout, "");
    writeLine(process.stdout, "Dry-run mode (no files uploaded). Standard atomic upload commands:");
    for (const line of formatManualUploadCommands(artifacts, options)) {
      writeLine(process.stdout, `  ${line}`);
    }
    return;
  }

  if (!options.keyPath) {
    throw new Error("Upload mode requires --key <pemPath> or CREWBOT_DEPLOY_SSH_KEY.");
  }
  await access(options.keyPath);

  runAtomicUpload(artifacts, options);

  writeLine(process.stdout, `Verifying published HTTPS feed at ${options.url}/ ...`);
  const remoteCheck = await verifyPublishedRemoteFeed({
    url: options.url,
    expectedVersion: artifacts.version,
    expectedSha512: artifacts.sha512,
    exeFileName: artifacts.exeFileName,
  });
  writeLine(
    process.stdout,
    `Remote verification passed: latest.yml HTTP 200 (Cache-Control: ${remoteCheck.cacheControl}), installer Range HTTP 206 (${remoteCheck.contentRange ?? "16 bytes"}).`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    writeLine(process.stderr, `publish-win-update failed: ${message}`);
    process.exitCode = 1;
  });
}
