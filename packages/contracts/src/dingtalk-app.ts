// DingTalk (钉钉): an internal app of the user's own organization, which this computer connects to
// with the app's Client ID and Client Secret over DingTalk's Stream mode. No crew bot service holds
// its credentials.

/** The avatar of the DingTalk Orchestrator agent that crew bot adds, so the dialog shows the agent it creates. */
export const DINGTALK_ORCHESTRATOR_AVATAR = { avatarSeed: "dingtalk-orchestrator", avatarHue: 215 } as const;

/** Where the user creates the app and copies its Client ID and Client Secret. */
export const DINGTALK_DEVELOPER_CONSOLE_URL = "https://open-dev.dingtalk.com/fe/app";
