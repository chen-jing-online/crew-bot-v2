const fs = require("node:fs");
const path = require("node:path");

module.exports = async function afterPack(context) {
  const resourcesDir = context.packager.getResourcesDir(context.appOutDir);
  const appUpdatePath = path.join(resourcesDir, "app-update.yml");
  if (!fs.existsSync(appUpdatePath)) {
    return;
  }

  const raw = fs.readFileSync(appUpdatePath, "utf8");
  const lineEnding = raw.includes("\r\n") ? "\r\n" : "\n";
  const replacement = "updaterCacheDirName: crew-bot-updater";
  const next = /^updaterCacheDirName:\s*.*$/m.test(raw)
    ? raw.replace(/^updaterCacheDirName:\s*.*$/m, replacement)
    : `${raw.trimEnd()}${lineEnding}${replacement}${lineEnding}`;

  if (next !== raw) {
    fs.writeFileSync(appUpdatePath, next, "utf8");
  }
};
