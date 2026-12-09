import { defineMessages } from "../../../message";

export const messages = defineMessages("error.mcp", {
  // MCP sign-in errors, and the sign-in page in the browser.
  "error.mcp.redirectByName": "This address is not reachable by name.",
  "error.mcp.redirectNotSignIn": "This address is not part of a sign-in.",
  "error.mcp.redirectRefused": "The sign-in was refused. Go back to crew bot and try again.",
  "error.mcp.redirectNoSignIn": "No sign-in is waiting for this. It may have ended.",
  "error.mcp.redirectSignedIn": "crew bot is signed in. You can close this window.",
  "error.mcp.signInFileUnreadable": "The MCP sign-in file is unreadable.",
  "error.mcp.signInFileTooLarge": "The MCP sign-in file is too large.",
  "error.mcp.unsupported": "MCP servers are not supported by this server.",
  "error.mcp.signInOnHost": "Sign-in to an MCP server works only in crew bot on the host computer.",
  "error.mcp.signInAppUnsupported": "This server does not support sign-in apps. Update crew bot on the host.",
  "error.mcp.redirectRelayed": "crew bot sent the sign-in to the server. You can close this window.",
});
