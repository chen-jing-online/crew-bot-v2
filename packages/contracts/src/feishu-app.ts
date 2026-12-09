// Feishu (飞书): a self-built app of the user's own tenant, which this computer connects to with the
// app's App ID and App Secret over Feishu's long connection. No crew bot service holds its credentials.

/** The avatar of the Feishu Orchestrator agent that crew bot adds, so the dialog shows the agent it creates. */
export const FEISHU_ORCHESTRATOR_AVATAR = { avatarSeed: "feishu-orchestrator", avatarHue: 185 } as const;

/** Where the user creates the app and copies its App ID and App Secret. */
export const FEISHU_DEVELOPER_CONSOLE_URL = "https://open.feishu.cn/app";
