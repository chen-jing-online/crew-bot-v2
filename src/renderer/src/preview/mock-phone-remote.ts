import {
  type CrewBotDesktopApi,
  DEFAULT_PHONE_REMOTE_LAN_PORT,
  DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
  type PhoneRemoteNotificationConfig,
  type PhoneRemotePairingSession,
  type PhoneRemoteStatus,
} from "@crewbot/contracts/ipc";
import { clone, type Listener } from "./mock-support";

export function createMockPhoneRemote(): CrewBotDesktopApi["phoneRemote"] {
  const listeners = new Set<Listener<PhoneRemoteStatus>>();
  const defaultNotifications: PhoneRemoteNotificationConfig = {
    enabled: true,
    desktopQuietWindowSec: DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
    ntfyUrl: null,
    hasNtfyToken: false,
    barkUrl: null,
    imFallbackEnabled: true,
  };
  let status: PhoneRemoteStatus = {
    config: {
      enabled: false,
      relayUrl: null,
      hasRelaySecret: false,
      lanEnabled: true,
      lanPort: DEFAULT_PHONE_REMOTE_LAN_PORT,
      pwaBaseUrl: null,
      hostName: "crew bot Preview",
      notifications: defaultNotifications,
    },
    relayState: "disabled",
    relayError: null,
    lanUrl: null,
    hostId: "cHJldmlldy1ob3N0LWlk",
    keyFingerprint: "A1B2-C3D4-E5F6-7890",
    pairing: null,
    pendingPairingApproval: null,
    devices: [],
    activeSessionCount: 0,
  };

  const publish = (next: PhoneRemoteStatus): PhoneRemoteStatus => {
    status = next;
    const snapshot = clone(status);
    for (const listener of listeners) listener(snapshot);
    return snapshot;
  };

  return {
    getStatus: async () => clone(status),
    setEnabled: async ({ enabled }) =>
      publish({
        ...status,
        config: { ...status.config, enabled },
        relayState: enabled ? (status.config.relayUrl ? "connected" : "disconnected") : "disabled",
        relayError: null,
        lanUrl: enabled && status.config.lanEnabled ? `http://127.0.0.1:${status.config.lanPort}` : null,
        pairing: enabled ? status.pairing : null,
      }),
    saveConfig: async (input) => {
      const prevNotif = status.config.notifications ?? defaultNotifications;
      const nextNotifications = input.notifications
        ? {
            ...prevNotif,
            ...(input.notifications.enabled !== undefined ? { enabled: input.notifications.enabled } : {}),
            ...(input.notifications.desktopQuietWindowSec !== undefined
              ? { desktopQuietWindowSec: input.notifications.desktopQuietWindowSec }
              : {}),
            ...(input.notifications.ntfyUrl !== undefined ? { ntfyUrl: input.notifications.ntfyUrl } : {}),
            ...(input.notifications.ntfyToken !== undefined
              ? { hasNtfyToken: input.notifications.ntfyToken !== null }
              : {}),
            ...(input.notifications.barkUrl !== undefined ? { barkUrl: input.notifications.barkUrl } : {}),
            ...(input.notifications.imFallbackEnabled !== undefined
              ? { imFallbackEnabled: input.notifications.imFallbackEnabled }
              : {}),
          }
        : prevNotif;
      const nextConfig = {
        ...status.config,
        ...(input.relayUrl !== undefined ? { relayUrl: input.relayUrl } : {}),
        ...(input.relaySecret !== undefined ? { hasRelaySecret: input.relaySecret !== null } : {}),
        ...(input.lanEnabled !== undefined ? { lanEnabled: input.lanEnabled } : {}),
        ...(input.lanPort !== undefined ? { lanPort: input.lanPort } : {}),
        ...(input.pwaBaseUrl !== undefined ? { pwaBaseUrl: input.pwaBaseUrl } : {}),
        ...(input.hostName !== undefined ? { hostName: input.hostName } : {}),
        notifications: nextNotifications,
      };
      return publish({
        ...status,
        config: nextConfig,
        relayState: nextConfig.enabled ? (nextConfig.relayUrl ? "connected" : "disconnected") : "disabled",
        lanUrl: nextConfig.enabled && nextConfig.lanEnabled ? `http://127.0.0.1:${nextConfig.lanPort}` : null,
      });
    },
    testRelay: async ({ relayUrl }) => ({
      ok: Boolean(relayUrl),
      latencyMs: 24,
      node: "relay.zzyxiangnian.xyz",
      error: null,
    }),
    startPairing: async () => {
      const pairing: PhoneRemotePairingSession = {
        sessionId: "preview-pair-1",
        pairingCode: "7KQ-2M9",
        qrUrl: "https://relay.zzyxiangnian.xyz/#pair=preview",
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
        lanUrl: status.lanUrl,
        relayUrl: status.config.relayUrl,
      };
      publish({ ...status, pairing });
      return clone(pairing);
    },
    cancelPairing: async () => publish({ ...status, pairing: null, pendingPairingApproval: null }),
    approvePairingRequest: async () => publish({ ...status, pendingPairingApproval: null }),
    rejectPairingRequest: async () => publish({ ...status, pendingPairingApproval: null }),
    listDevices: async () => clone(status.devices),
    revokeDevice: async ({ deviceId }) =>
      publish({
        ...status,
        devices: status.devices.filter((device) => device.id !== deviceId),
      }),
    revokeAllDevices: async () => publish({ ...status, devices: [], activeSessionCount: 0 }),
    sendTestNotification: async () => ({
      ok: true,
      deliveredChannels: ["push-stream"],
      error: null,
    }),
    onStatusChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
