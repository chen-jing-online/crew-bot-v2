import type { MessagingDesktopApi } from "@crewbot/contracts/ipc";

/** The domestic messaging connectors of the preview host (Feishu, DingTalk, QQ, WeCom). */
export function createMockMessaging(_orchestrator: () => string): MessagingDesktopApi {
  return {
    getFeishuOverview: async () => ({ connections: [] }),
    connectFeishuApp: async () => {
      throw new Error("Feishu is not available in the preview.");
    },
    disconnectFeishuApp: async () => undefined,
    reconnectFeishuApp: async () => undefined,
    setFeishuEnabled: async () => undefined,
    addFeishuOrchestrator: async () => ({ agentId: "", sectionId: null }),
    getDingTalkOverview: async () => ({ connections: [] }),
    connectDingTalkApp: async () => {
      throw new Error("DingTalk is not available in the preview.");
    },
    disconnectDingTalkApp: async () => undefined,
    reconnectDingTalkApp: async () => undefined,
    setDingTalkEnabled: async () => undefined,
    addDingTalkOrchestrator: async () => ({ agentId: "", sectionId: null }),
    getQQOverview: async () => ({ connections: [] }),
    connectQQRobot: async () => {
      throw new Error("QQ is not available in the preview.");
    },
    disconnectQQRobot: async () => undefined,
    reconnectQQRobot: async () => undefined,
    setQQEnabled: async () => undefined,
    addQQOrchestrator: async () => ({ agentId: "", sectionId: null }),
    getWeComOverview: async () => ({ connections: [] }),
    connectWeComRobot: async () => {
      throw new Error("WeCom is not available in the preview.");
    },
    disconnectWeComRobot: async () => undefined,
    reconnectWeComRobot: async () => undefined,
    setWeComEnabled: async () => undefined,
    addWeComOrchestrator: async () => ({ agentId: "", sectionId: null }),
    startConnectorQrOnboarding: async (input) => ({
      sessionId: `preview-${input.platform}`,
      platform: input.platform,
      status: "waiting",
      qrUrl: `https://example.com/preview/${input.platform}`,
      userCode: input.platform === "dingtalk" || input.platform === "feishu" ? "OPEN-2026-DEMO" : null,
      expiresAt: Date.now() + 5 * 60_000,
      workspaceId: null,
      error: null,
    }),
    getConnectorQrState: async () => ({
      sessionId: null,
      platform: null,
      status: "idle",
      qrUrl: null,
      userCode: null,
      expiresAt: null,
      workspaceId: null,
      error: null,
    }),
    cancelConnectorQrOnboarding: async () => undefined,
  };
}
