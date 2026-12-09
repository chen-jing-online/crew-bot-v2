// QQ: an official QQ robot from the QQ Open Platform, which this computer connects to with the robot's
// AppID and AppSecret over QQ's WebSocket gateway. No crew bot service holds its credentials.

/** The avatar of the QQ Orchestrator agent that crew bot adds, so the dialog shows the agent it creates. */
export const QQ_ORCHESTRATOR_AVATAR = { avatarSeed: "qq-orchestrator", avatarHue: 0 } as const;

/** Where the user creates the robot and copies its AppID and AppSecret. */
export const QQ_DEVELOPER_CONSOLE_URL = "https://q.qq.com/qqbot/";
