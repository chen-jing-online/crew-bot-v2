import { defineMessages } from "../../../message";

export const messages = defineMessages("error.update", {
  // Updater state the user reads.
  "error.update.unsupported": "Updates are available in installed desktop builds.",
  "error.update.notReady": "An update is not ready to install.",
  "error.update.restartFailed": "crew bot could not restart to install the update.",
  "error.update.downloadStalled": "The update download stopped responding. Try again.",
  "error.update.installFailed": "Could not install the update. Quit and reopen crew bot, then try again.",
  "error.update.downloadFailed": "Could not download the update. Try again.",
  "error.update.checkFailed": "Could not check for updates. Try again.",
  "error.update.checkStalled": "The update check stopped responding. Try again.",
  "error.update.checkOffline": "Could not reach the update service. Check your internet connection, then try again.",
  "error.update.checkUnavailable":
    "The update service did not answer. crew bot tries again on its own in a few minutes.",
  "error.update.checkNoRelease":
    "No published update was found for this platform. crew bot tries again on its own in a few minutes.",
  "error.update.managedByNix": "Nix installs updates for this copy of crew bot. Update it with Nix.",
  "error.update.managedByHost":
    "Updates on this Mac are installed by the host. The update stays ready until the host's maintenance runs.",
  "error.update.siblingSession":
    "Another crew bot session is still running from this application. Stop crew bot in every other macOS user account first, then install the update again.",
  "error.update.siblingSessionSameAccount":
    "Another crew bot process is still running in this user account. Quit it, then install the update again.",
  "error.update.siblingCheckFailed": "Could not verify other crew bot sessions. Try again before installing.",
  "error.update.readOnlyLocation":
    "crew bot cannot install updates from this location. Quit crew bot. In Finder, drag crew bot into the Applications folder (if it is already there, drag it out and back in). Then open crew bot and install the update again.",
  // A joined server's admin reads these from the host.
  "error.update.remoteDisabled": "Updates from server admins are turned off on this computer.",
  "error.update.restartStarted": "crew bot is already restarting to install the update.",
  "error.update.alreadyRestarting": "crew bot is already restarting.",
});
