import { defineMessages } from "../../../message";

export const messages = defineMessages("status.host", {
  // Status lines of the WebRTC host.
  "status.host.registered": "Registered this crew bot for WebRTC access.",
  "status.host.keyRotated": "Server key changed. Paired devices stay paired.",
  "status.host.identityUpdated": "Server identity updated.",
  "status.host.starting": "Starting the WebRTC host…",
  "status.host.ready": "This crew bot is ready for WebRTC connections.",
  "status.host.signalLost": "Other devices cannot reach this crew bot now. It connects again.",
  "status.host.stopping": "Making this crew bot private…",
  "status.host.private": "This crew bot is private.",
  "status.host.removed": "This crew bot was removed from your account. Publish it again to share it.",
});
