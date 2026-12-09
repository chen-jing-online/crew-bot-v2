import {
  DEFAULT_PHONE_REMOTE_LAN_PORT,
  DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
  type PhoneRemotePairingSession,
  type PhoneRemoteStatus,
  type PhoneRemoteTestNotificationResult,
  type PhoneRemoteTestRelayResult,
} from "@crewbot/contracts/ipc";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { PhoneRemoteSettingsSection } from "./PhoneRemoteSettingsSection";
import type { PhoneRemoteApi } from "./phone-remote-port";

function createTestApi(
  initialOverrides: Partial<PhoneRemoteStatus> = {},
  testNotifyImpl?: () => Promise<PhoneRemoteTestNotificationResult>,
) {
  const listeners = new Set<(status: PhoneRemoteStatus) => void>();
  let state: PhoneRemoteStatus = {
    config: {
      enabled: false,
      relayUrl: null,
      hasRelaySecret: false,
      lanEnabled: true,
      lanPort: DEFAULT_PHONE_REMOTE_LAN_PORT,
      pwaBaseUrl: null,
      hostName: "Studio PC",
      notifications: {
        enabled: true,
        desktopQuietWindowSec: DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
        ntfyUrl: null,
        hasNtfyToken: false,
        barkUrl: null,
        imFallbackEnabled: true,
      },
    },
    relayState: "disabled",
    relayError: null,
    lanUrl: null,
    hostId: "cHJldmlldy1ob3N0LWlk",
    keyFingerprint: "A1B2-C3D4-E5F6-7890",
    pairing: null,
    devices: [],
    activeSessionCount: 0,
    ...initialOverrides,
  };

  const emit = (next: PhoneRemoteStatus): PhoneRemoteStatus => {
    state = next;
    for (const listener of listeners) listener(structuredClone(state));
    return structuredClone(state);
  };

  const getStatus = vi.fn(async () => structuredClone(state));
  const setEnabled = vi.fn(async ({ enabled }: { enabled: boolean }) =>
    emit({
      ...state,
      config: { ...state.config, enabled },
      relayState: enabled ? (state.config.relayUrl ? "connected" : "disconnected") : "disabled",
      lanUrl: enabled ? "http://192.168.1.50:8810" : null,
      pairing: enabled ? state.pairing : null,
    }),
  );
  const saveConfig = vi.fn(async (input: Parameters<PhoneRemoteApi["saveConfig"]>[0]) => {
    const prevNotifications = state.config.notifications ?? {
      enabled: true,
      desktopQuietWindowSec: DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
      ntfyUrl: null,
      hasNtfyToken: false,
      barkUrl: null,
      imFallbackEnabled: true,
    };
    const nextNotifications = input.notifications
      ? {
          ...prevNotifications,
          ...(input.notifications.enabled !== undefined ? { enabled: input.notifications.enabled } : {}),
          ...(input.notifications.desktopQuietWindowSec !== undefined
            ? { desktopQuietWindowSec: input.notifications.desktopQuietWindowSec }
            : {}),
          ...(input.notifications.ntfyUrl !== undefined ? { ntfyUrl: input.notifications.ntfyUrl } : {}),
          ...(input.notifications.ntfyToken !== undefined
            ? { hasNtfyToken: input.notifications.ntfyToken !== null && input.notifications.ntfyToken.length > 0 }
            : {}),
          ...(input.notifications.barkUrl !== undefined ? { barkUrl: input.notifications.barkUrl } : {}),
          ...(input.notifications.imFallbackEnabled !== undefined
            ? { imFallbackEnabled: input.notifications.imFallbackEnabled }
            : {}),
        }
      : prevNotifications;
    return emit({
      ...state,
      config: {
        ...state.config,
        ...(input.relayUrl !== undefined ? { relayUrl: input.relayUrl } : {}),
        ...(input.relaySecret !== undefined ? { hasRelaySecret: input.relaySecret !== null } : {}),
        ...(input.pwaBaseUrl !== undefined ? { pwaBaseUrl: input.pwaBaseUrl } : {}),
        ...(input.hostName !== undefined ? { hostName: input.hostName } : {}),
        notifications: nextNotifications,
      },
    });
  });
  const testRelay = vi.fn(
    async (): Promise<PhoneRemoteTestRelayResult> => ({
      ok: true,
      latencyMs: 18,
      node: "relay.zzyxiangnian.xyz",
      error: null,
    }),
  );
  const startPairing = vi.fn(async (): Promise<PhoneRemotePairingSession> => {
    const pairing: PhoneRemotePairingSession = {
      sessionId: "pair-1",
      pairingCode: "7KQ-2M9",
      qrUrl: "https://relay.zzyxiangnian.xyz/#pair=eyJ2IjoxfQ",
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
      lanUrl: state.lanUrl,
      relayUrl: state.config.relayUrl,
    };
    emit({ ...state, pairing });
    return pairing;
  });
  const cancelPairing = vi.fn(async () => emit({ ...state, pairing: null }));
  const approvePairingRequest = vi.fn(async () => emit({ ...state, pendingPairingApproval: null }));
  const rejectPairingRequest = vi.fn(async () => emit({ ...state, pendingPairingApproval: null }));
  const listDevices = vi.fn(async () => structuredClone(state.devices));
  const revokeDevice = vi.fn(async ({ deviceId }: { deviceId: string }) =>
    emit({
      ...state,
      devices: state.devices.filter((d) => d.id !== deviceId),
    }),
  );
  const revokeAllDevices = vi.fn(async () => emit({ ...state, devices: [], activeSessionCount: 0 }));
  const sendTestNotification = vi.fn(
    testNotifyImpl ??
      (async (): Promise<PhoneRemoteTestNotificationResult> => ({
        ok: true,
        deliveredChannels: ["push-stream", "ntfy"],
        error: null,
      })),
  );

  const api: PhoneRemoteApi = {
    getStatus,
    setEnabled,
    saveConfig,
    testRelay,
    startPairing,
    cancelPairing,
    approvePairingRequest,
    rejectPairingRequest,
    listDevices,
    revokeDevice,
    revokeAllDevices,
    sendTestNotification,
    onStatusChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    api,
    emit,
    spies: {
      getStatus,
      setEnabled,
      saveConfig,
      testRelay,
      startPairing,
      cancelPairing,
      revokeDevice,
      revokeAllDevices,
      sendTestNotification,
    },
  };
}

afterEach(() => {
  cleanup();
});

describe("PhoneRemoteSettingsSection", () => {
  it("loads status, toggles enabled state, saves config without echoing secret, and tests relay connection", async () => {
    const { api, spies } = createTestApi();

    render(() => (
      <StaticI18nProvider locale="en">
        <PhoneRemoteSettingsSection api={api} />
      </StaticI18nProvider>
    ));

    await waitFor(() => {
      expect(screen.getByText("A1B2-C3D4-E5F6-7890")).toBeTruthy();
    });
    expect(spies.getStatus).toHaveBeenCalledTimes(1);

    const masterSwitch = screen.getByRole("switch", { name: "Enable phone remote access" });
    await fireEvent.click(masterSwitch);
    await waitFor(() => {
      expect(spies.setEnabled).toHaveBeenCalledWith({ enabled: true });
      expect(screen.getByText("http://192.168.1.50:8810")).toBeTruthy();
    });

    const relayUrlInput = screen.getByLabelText("Relay server URL");
    const secretInput = screen.getByLabelText("Relay auth secret");
    await fireEvent.input(relayUrlInput, { target: { value: "wss://relay.zzyxiangnian.xyz" } });
    await fireEvent.input(secretInput, { target: { value: "super-secret-value" } });

    const testButton = screen.getByRole("button", { name: "Test connection" });
    await fireEvent.click(testButton);
    await waitFor(() => {
      expect(spies.testRelay).toHaveBeenCalledWith({
        relayUrl: "wss://relay.zzyxiangnian.xyz",
        relaySecret: "super-secret-value",
      });
      expect(screen.getByText("Connected to relay.zzyxiangnian.xyz (18 ms).")).toBeTruthy();
    });

    const saveButton = screen.getByRole("button", { name: "Save settings" });
    await fireEvent.click(saveButton);
    await waitFor(() => {
      expect(spies.saveConfig).toHaveBeenCalledWith({
        relayUrl: "wss://relay.zzyxiangnian.xyz",
        relaySecret: "super-secret-value",
        pwaBaseUrl: null,
        hostName: "Studio PC",
        notifications: {
          enabled: true,
          desktopQuietWindowSec: 30,
          ntfyUrl: null,
          barkUrl: null,
          imFallbackEnabled: true,
        },
      });
      expect(screen.getByText("Phone remote settings saved.")).toBeTruthy();
    });
    expect(secretInput).toHaveProperty("value", "");
  });

  it("displays QR code, 6-char short code tiles, live countdown, and cancels pairing", async () => {
    const { api, spies } = createTestApi({
      config: {
        enabled: true,
        relayUrl: "wss://relay.zzyxiangnian.xyz",
        hasRelaySecret: true,
        lanEnabled: true,
        lanPort: DEFAULT_PHONE_REMOTE_LAN_PORT,
        pwaBaseUrl: "https://relay.zzyxiangnian.xyz",
        hostName: "Studio PC",
      },
      relayState: "connected",
      lanUrl: "http://192.168.1.50:8810",
    });

    render(() => (
      <StaticI18nProvider locale="en">
        <PhoneRemoteSettingsSection api={api} />
      </StaticI18nProvider>
    ));

    const startBtn = await screen.findByRole("button", { name: "Start pairing" });
    await fireEvent.click(startBtn);

    await waitFor(() => {
      expect(spies.startPairing).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("img", { name: "Phone pairing QR code" })).toBeTruthy();
      expect(screen.getByText("7")).toBeTruthy();
      expect(screen.getByText("K")).toBeTruthy();
      expect(screen.getByText("Q")).toBeTruthy();
      expect(screen.getByText("Host fingerprint: A1B2-C3D4-E5F6-7890")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Copy web pairing link" })).toBeTruthy();
      expect(screen.getByText(/Expires in \d+s/)).toBeTruthy();
    });

    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    await fireEvent.click(cancelBtn);
    await waitFor(() => {
      expect(spies.cancelPairing).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("img", { name: "Phone pairing QR code" })).toBeNull();
    });
  });

  it("renders paired devices with route/online badges and revokes single or all devices", async () => {
    const { api, spies } = createTestApi({
      config: {
        enabled: true,
        relayUrl: "wss://relay.zzyxiangnian.xyz",
        hasRelaySecret: true,
        lanEnabled: true,
        lanPort: DEFAULT_PHONE_REMOTE_LAN_PORT,
        pwaBaseUrl: null,
        hostName: "Studio PC",
      },
      relayState: "connected",
      lanUrl: "http://192.168.1.50:8810",
      devices: [
        {
          id: "dev-1",
          name: "iPhone 16 Pro",
          agent: "crewbot-mobile/1",
          pairedAt: "2026-12-05T10:00:00.000Z",
          lastSeenAt: "2026-12-05T11:30:00.000Z",
          connected: true,
          lastRoute: "relay",
          deviceType: "mobile",
          persistence: "personal",
        },
        {
          id: "dev-2",
          name: "Chrome on Windows",
          agent: "crewbot-mobile/1",
          pairedAt: "2026-12-05T09:00:00.000Z",
          lastSeenAt: null,
          connected: false,
          lastRoute: "lan",
          deviceType: "browser",
          persistence: "temporary",
        },
      ],
      activeSessionCount: 1,
    });

    render(() => (
      <StaticI18nProvider locale="en">
        <PhoneRemoteSettingsSection api={api} />
      </StaticI18nProvider>
    ));

    await waitFor(() => {
      expect(screen.getByText("iPhone 16 Pro")).toBeTruthy();
      expect(screen.getByText("Chrome on Windows")).toBeTruthy();
      expect(screen.getByText("Browser")).toBeTruthy();
      expect(screen.getByText("Temporary")).toBeTruthy();
      expect(screen.getByText("Browser sessions inactive for 7 days are automatically revoked.")).toBeTruthy();
      expect(screen.getByText("Online")).toBeTruthy();
      expect(screen.getByText("Relay")).toBeTruthy();
      expect(screen.getByText("LAN")).toBeTruthy();
    });

    const revokeButtons = screen.getAllByRole("button", { name: "Revoke" });
    expect(revokeButtons).toHaveLength(2);
    const firstRevoke = revokeButtons[0];
    if (firstRevoke) await fireEvent.click(firstRevoke);
    await waitFor(() => {
      expect(spies.revokeDevice).toHaveBeenCalledWith({ deviceId: "dev-1" });
      expect(screen.queryByText("iPhone 16 Pro")).toBeNull();
    });

    const revokeAllButton = screen.getByRole("button", { name: "Revoke all" });
    await fireEvent.click(revokeAllButton);
    await waitFor(() => {
      expect(spies.revokeAllDevices).toHaveBeenCalledTimes(1);
      expect(screen.getByText("No phones paired yet. Start pairing to connect a mobile device.")).toBeTruthy();
    });
  });

  it("saves smart anti-disturb notification settings with write-only ntfy token and runs one-click test notification", async () => {
    const { api, spies } = createTestApi({
      config: {
        enabled: true,
        relayUrl: "wss://relay.zzyxiangnian.xyz",
        hasRelaySecret: true,
        lanEnabled: true,
        lanPort: DEFAULT_PHONE_REMOTE_LAN_PORT,
        pwaBaseUrl: null,
        hostName: "Studio PC",
        notifications: {
          enabled: true,
          desktopQuietWindowSec: 30,
          ntfyUrl: null,
          hasNtfyToken: false,
          barkUrl: null,
          imFallbackEnabled: true,
        },
      },
      relayState: "connected",
    });

    render(() => (
      <StaticI18nProvider locale="en">
        <PhoneRemoteSettingsSection api={api} />
      </StaticI18nProvider>
    ));

    expect(await screen.findByText("Notifications and do not disturb")).toBeTruthy();
    expect(
      screen.getByText(
        "Built-in channels deliver on a best-effort basis; on Android devices without GMS where background apps are killed, rely on Feishu or DingTalk fallback.",
      ),
    ).toBeTruthy();

    const quietInput = screen.getByLabelText("Desktop active quiet window (seconds)");
    const ntfyUrlInput = screen.getByLabelText("ntfy topic URL (optional)");
    const ntfyTokenInput = screen.getByLabelText("ntfy access token (optional)");
    const barkUrlInput = screen.getByLabelText("Bark push URL (optional)");
    const imFallbackSwitch = screen.getByRole("switch", { name: "Feishu / DingTalk offline high-priority fallback" });

    await fireEvent.input(quietInput, { target: { value: "45" } });
    await fireEvent.input(ntfyUrlInput, { target: { value: "https://ntfy.sh/crewbot-alerts" } });
    await fireEvent.input(ntfyTokenInput, { target: { value: "tk_write_only_123" } });
    await fireEvent.input(barkUrlInput, { target: { value: "https://api.day.app/mykey" } });
    await fireEvent.click(imFallbackSwitch);

    const saveButtons = screen.getAllByRole("button", { name: "Save settings" });
    const bottomSave = saveButtons.at(-1);
    if (bottomSave) await fireEvent.click(bottomSave);

    await waitFor(() => {
      expect(spies.saveConfig).toHaveBeenCalledWith({
        relayUrl: "wss://relay.zzyxiangnian.xyz",
        pwaBaseUrl: null,
        hostName: "Studio PC",
        notifications: {
          enabled: true,
          desktopQuietWindowSec: 45,
          ntfyUrl: "https://ntfy.sh/crewbot-alerts",
          ntfyToken: "tk_write_only_123",
          barkUrl: "https://api.day.app/mykey",
          imFallbackEnabled: false,
        },
      });
    });
    expect(ntfyTokenInput).toHaveProperty("value", "");

    const clearTokenBtn = await screen.findByRole("button", { name: "Clear token" });
    await fireEvent.click(clearTokenBtn);
    const saveAfterClear = screen.getAllByRole("button", { name: "Save settings" }).at(-1);
    if (saveAfterClear) await fireEvent.click(saveAfterClear);

    await waitFor(() => {
      expect(spies.saveConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({
          notifications: expect.objectContaining({
            ntfyToken: null,
          }),
        }),
      );
    });

    const testNotifyBtn = screen.getByRole("button", { name: "Send test notification" });
    await fireEvent.click(testNotifyBtn);
    expect(await screen.findByText("Test alert sent via: push-stream, ntfy.")).toBeTruthy();
    expect(spies.sendTestNotification).toHaveBeenCalledTimes(1);
  });
});
