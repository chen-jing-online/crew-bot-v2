import { defineMessages } from "../../../message";

export const messages = defineMessages("error.app", {
  "error.app.notificationsUnsupported": "This system does not support desktop notifications.",
  "error.app.notificationSettingsMissing": "This system has no notification settings page.",
  "error.app.macSecureStorageUnavailable": "macOS secure storage is unavailable.",
  "error.app.secretStorageUnavailable": "System secret storage is unavailable.",
  "error.app.remoteIdentityUnavailable": "The remote host identity is unavailable.",
});
