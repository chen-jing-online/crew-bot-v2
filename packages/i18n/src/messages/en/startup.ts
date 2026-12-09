import { defineMessages } from "../../message";

export const messages = defineMessages("startup", {
  // The one native error box: the app could not start, so no renderer exists to show it.
  "startup.failedTitle": "crew bot couldn’t start",
  "startup.failedBody":
    "{message}\n\nYour local data was not reset or overwritten. See the troubleshooting guide for recovery steps.",
  // Shown while crew bot runs, when another program changed `app.asar`: the next start would fail with no message.
  "startup.archiveChangedTitle": "crew bot files were changed",
  "startup.archiveChangedBody":
    "Another program changed the crew bot file app.asar. crew bot runs now, but it will not open after you quit it.\n\nTo repair crew bot, install it again. Your local data stays.",
  "startup.archiveChangedDownload": "Download crew bot",
  // The entry of the main process shows this when a program file cannot load, so no crew bot code can run.
  "startup.filesDamagedBody":
    "Some crew bot files are damaged or missing.\n\nTo repair crew bot, install it again. Your local data stays.",
  // An older crew bot started over data that a newer one migrated: it installs the latest release.
  "startup.newerDataUpdatingTitle": "Updating crew bot",
  "startup.newerDataUpdatingBody":
    "A newer version of crew bot saved your data. crew bot installs the latest version and then opens again.\n\nYour local data was not reset or overwritten.",
  "startup.newerDataTitle": "Install the latest crew bot",
  "startup.newerDataBody":
    "A newer version of crew bot saved your data, and this version ({version}) cannot open it. Install the latest version to open your data.\n\nYour local data was not reset or overwritten.",
  "startup.newerDataDownload": "Download crew bot",
  "startup.newerDataGuide": "Open guide",
  "startup.newerDataQuit": "Quit",
  // The recovery window: one version did not finish its start several times in a row. It shows before
  // the next start, from the main process, with no renderer.
  "startup.recoveryWindowTitle": "crew bot recovery",
  "startup.recoveryTitle": "crew bot did not open",
  "startup.recoveryBody": {
    one: "crew bot {version} stopped before it opened, {count} time in a row. Your local data was not reset or overwritten.",
    other:
      "crew bot {version} stopped before it opened, {count} times in a row. Your local data was not reset or overwritten.",
  },
  "startup.recoveryHint":
    "Try again, or install the last version that opened. To get help, export the diagnostics and send the file with your report.",
  "startup.recoveryRetry": "Try again",
  "startup.recoveryPreviousVersion": "Download previous version",
  "startup.recoveryExportDiagnostics": "Export diagnostics",
  "startup.recoveryOpenDataFolder": "Open data folder",
  "startup.recoveryQuit": "Quit",
  "startup.recoveryDiagnosticsSaved": "The diagnostics file is saved.",
  "startup.recoveryActionFailed": "crew bot could not do this action.",
});
