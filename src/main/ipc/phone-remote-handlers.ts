import {
  DEFAULT_PHONE_REMOTE_LAN_PORT,
  DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
  decodePhoneRemotePairingApprovalDecisionInput,
  decodePhoneRemoteTestRelayInput,
  decodeRevokePhoneRemoteDeviceInput,
  decodeSavePhoneRemoteConfigInput,
  decodeSetPhoneRemoteEnabledInput,
  type PhoneRemoteDevice,
  type PhoneRemoteNotificationConfig,
  type PhoneRemotePairingApprovalDecisionInput,
  type PhoneRemotePairingSession,
  type PhoneRemoteStatus,
  type PhoneRemoteTestNotificationResult,
  type PhoneRemoteTestRelayInput,
  type PhoneRemoteTestRelayResult,
  type RevokePhoneRemoteDeviceInput,
  type SavePhoneRemoteConfigInput,
  type SetPhoneRemoteEnabledInput,
} from "@crewbot/contracts/ipc";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface PhoneRemoteServicePort {
  getStatus(): Promise<PhoneRemoteStatus> | PhoneRemoteStatus;
  setEnabled(input: SetPhoneRemoteEnabledInput): Promise<PhoneRemoteStatus> | PhoneRemoteStatus;
  saveConfig(input: SavePhoneRemoteConfigInput): Promise<PhoneRemoteStatus> | PhoneRemoteStatus;
  testRelay(input: PhoneRemoteTestRelayInput): Promise<PhoneRemoteTestRelayResult> | PhoneRemoteTestRelayResult;
  startPairing(): Promise<PhoneRemotePairingSession> | PhoneRemotePairingSession;
  cancelPairing(): Promise<PhoneRemoteStatus> | PhoneRemoteStatus;
  approvePairingRequest(input: PhoneRemotePairingApprovalDecisionInput): Promise<PhoneRemoteStatus> | PhoneRemoteStatus;
  rejectPairingRequest(input: PhoneRemotePairingApprovalDecisionInput): Promise<PhoneRemoteStatus> | PhoneRemoteStatus;
  listDevices(): Promise<PhoneRemoteDevice[]> | PhoneRemoteDevice[];
  revokeDevice(input: RevokePhoneRemoteDeviceInput): Promise<PhoneRemoteStatus> | PhoneRemoteStatus;
  revokeAllDevices(): Promise<PhoneRemoteStatus> | PhoneRemoteStatus;
  sendTestNotification(): Promise<PhoneRemoteTestNotificationResult> | PhoneRemoteTestNotificationResult;
}

export interface PhoneRemoteIpcDependencies {
  service?: PhoneRemoteServicePort;
  onStatusChanged?: (status: PhoneRemoteStatus) => void;
}

function defaultStubNotifications(): PhoneRemoteNotificationConfig {
  return {
    enabled: true,
    desktopQuietWindowSec: DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
    ntfyUrl: null,
    hasNtfyToken: false,
    barkUrl: null,
    imFallbackEnabled: true,
  };
}

function createStubPhoneRemoteService(onStatusChanged?: (status: PhoneRemoteStatus) => void): PhoneRemoteServicePort {
  let status: PhoneRemoteStatus = {
    config: {
      enabled: false,
      relayUrl: null,
      hasRelaySecret: false,
      lanEnabled: true,
      lanPort: DEFAULT_PHONE_REMOTE_LAN_PORT,
      pwaBaseUrl: null,
      hostName: null,
      notifications: defaultStubNotifications(),
    },
    relayState: "disabled",
    relayError: null,
    lanUrl: null,
    hostId: null,
    keyFingerprint: null,
    pairing: null,
    pendingPairingApproval: null,
    devices: [],
    activeSessionCount: 0,
  };

  const publish = (next: PhoneRemoteStatus): PhoneRemoteStatus => {
    status = next;
    const snapshot = structuredClone(status);
    onStatusChanged?.(snapshot);
    return snapshot;
  };

  return {
    getStatus: () => structuredClone(status),
    setEnabled: ({ enabled }) =>
      publish({
        ...status,
        config: { ...status.config, enabled },
        relayState: enabled ? "disconnected" : "disabled",
        relayError: null,
        pairing: enabled ? status.pairing : null,
      }),
    saveConfig: (input) => {
      const prevNotif = status.config.notifications ?? defaultStubNotifications();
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
      return publish({ ...status, config: nextConfig });
    },
    testRelay: () => ({
      ok: false,
      latencyMs: null,
      node: null,
      error: "Phone remote relay host service is not wired yet.",
    }),
    startPairing: () => {
      throw new Error("Phone remote pairing is not wired yet.");
    },
    cancelPairing: () => publish({ ...status, pairing: null, pendingPairingApproval: null }),
    approvePairingRequest: () => publish({ ...status, pendingPairingApproval: null }),
    rejectPairingRequest: () => publish({ ...status, pendingPairingApproval: null }),
    listDevices: () => structuredClone(status.devices),
    revokeDevice: ({ deviceId }) =>
      publish({
        ...status,
        devices: status.devices.filter((device) => device.id !== deviceId),
      }),
    revokeAllDevices: () => publish({ ...status, devices: [], activeSessionCount: 0 }),
    sendTestNotification: () => ({
      ok: false,
      deliveredChannels: [],
      error: "Phone remote push service is not wired yet.",
    }),
  };
}

export function phoneRemoteIpcHandlers(
  dependencies: PhoneRemoteIpcDependencies = {},
): Pick<IpcGroupHandlers, "phoneRemote"> {
  const service = dependencies.service ?? createStubPhoneRemoteService(dependencies.onStatusChanged);
  return {
    phoneRemote: {
      getStatus: handler(() => service.getStatus()),
      setEnabled: payloadHandler(decodeSetPhoneRemoteEnabledInput, (input) => service.setEnabled(input)),
      saveConfig: payloadHandler(decodeSavePhoneRemoteConfigInput, (input) => service.saveConfig(input)),
      testRelay: payloadHandler(decodePhoneRemoteTestRelayInput, (input) => service.testRelay(input)),
      startPairing: handler(() => service.startPairing()),
      cancelPairing: handler(() => service.cancelPairing()),
      approvePairingRequest: payloadHandler(decodePhoneRemotePairingApprovalDecisionInput, (input) =>
        service.approvePairingRequest(input),
      ),
      rejectPairingRequest: payloadHandler(decodePhoneRemotePairingApprovalDecisionInput, (input) =>
        service.rejectPairingRequest(input),
      ),
      listDevices: handler(() => service.listDevices()),
      revokeDevice: payloadHandler(decodeRevokePhoneRemoteDeviceInput, (input) => service.revokeDevice(input)),
      revokeAllDevices: handler(() => service.revokeAllDevices()),
      sendTestNotification: handler(() => service.sendTestNotification()),
    },
  };
}
