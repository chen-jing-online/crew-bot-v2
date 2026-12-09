// WeCom (企业微信): a smart robot of the user's own organization, which this computer connects to with
// the robot's Bot ID and Secret over WeCom's long connection. No crew bot service holds its credentials.

/** The avatar of the WeCom Orchestrator agent that crew bot adds, so the dialog shows the agent it creates. */
export const WECOM_ORCHESTRATOR_AVATAR = { avatarSeed: "wecom-orchestrator", avatarHue: 100 } as const;

/** Where the user creates the robot: the WeCom admin console. */
export const WECOM_DEVELOPER_CONSOLE_URL = "https://work.weixin.qq.com/wework_admin/frame";
