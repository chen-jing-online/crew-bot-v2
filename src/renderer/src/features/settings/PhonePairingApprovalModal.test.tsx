import {
  DEFAULT_PHONE_REMOTE_LAN_PORT,
  type PhoneRemotePendingPairingApproval,
  type PhoneRemoteStatus,
} from "@crewbot/contracts/ipc";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { PhonePairingApprovalModal } from "./PhonePairingApprovalModal";
import type { PhoneRemoteApi } from "./phone-remote-port";

function createApprovalTestApi(initialPending: PhoneRemotePendingPairingApproval | null = null) {
  const listeners = new Set<(status: PhoneRemoteStatus) => void>();
  let state: PhoneRemoteStatus = {
    config: {
      enabled: true,
      relayUrl: "wss://relay.zzyxiangnian.xyz",
      hasRelaySecret: true,
      lanEnabled: false,
      lanPort: DEFAULT_PHONE_REMOTE_LAN_PORT,
      pwaBaseUrl: "https://relay.zzyxiangnian.xyz",
      hostName: "Studio PC",
    },
    relayState: "connected",
    relayError: null,
    lanUrl: null,
    hostId: "host-id-1",
    keyFingerprint: "A1B2-C3D4-E5F6-7890",
    pairing: null,
    pendingPairingApproval: initialPending,
    devices: [],
    activeSessionCount: 0,
  };

  const emit = (next: PhoneRemoteStatus): PhoneRemoteStatus => {
    state = next;
    for (const listener of listeners) listener(structuredClone(state));
    return structuredClone(state);
  };

  const approvePairingRequest = vi.fn(async ({ requestId }: { requestId: string }) => {
    expect(requestId).toBe(state.pendingPairingApproval?.requestId);
    return emit({ ...state, pendingPairingApproval: null });
  });

  const rejectPairingRequest = vi.fn(async ({ requestId }: { requestId: string }) => {
    expect(requestId).toBe(state.pendingPairingApproval?.requestId);
    return emit({ ...state, pendingPairingApproval: null });
  });

  const api: PhoneRemoteApi = {
    getStatus: vi.fn(async () => structuredClone(state)),
    setEnabled: vi.fn(async () => structuredClone(state)),
    saveConfig: vi.fn(async () => structuredClone(state)),
    testRelay: vi.fn(async () => ({ ok: true, latencyMs: 10, node: "relay", error: null })),
    startPairing: vi.fn(async () => {
      throw new Error("not used");
    }),
    cancelPairing: vi.fn(async () => structuredClone(state)),
    approvePairingRequest,
    rejectPairingRequest,
    listDevices: vi.fn(async () => []),
    revokeDevice: vi.fn(async () => structuredClone(state)),
    revokeAllDevices: vi.fn(async () => structuredClone(state)),
    sendTestNotification: vi.fn(async () => ({ ok: true, deliveredChannels: [], error: null })),
    onStatusChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    api,
    emitPending: (pending: PhoneRemotePendingPairingApproval | null) =>
      emit({ ...state, pendingPairingApproval: pending }),
    spies: { approvePairingRequest, rejectPairingRequest },
  };
}

const SAMPLE_PENDING: PhoneRemotePendingPairingApproval = {
  requestId: "req-pair-42",
  deviceName: "Chrome on Windows",
  deviceType: "browser",
  clientOs: "Windows",
  fingerprint: "9F2A-4B1C",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};

afterEach(() => {
  cleanup();
});

describe("PhonePairingApprovalModal", () => {
  it("stays closed when no pairing approval is pending, then opens via onStatusChanged and approves", async () => {
    const { api, emitPending, spies } = createApprovalTestApi(null);

    render(() => (
      <StaticI18nProvider locale="en">
        <PhonePairingApprovalModal api={api} />
      </StaticI18nProvider>
    ));

    expect(screen.queryByRole("dialog")).toBeNull();

    emitPending({
      ...SAMPLE_PENDING,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(screen.getByText("New device wants to connect")).toBeTruthy();
      expect(screen.getByText("New device request: Browser · Windows · Fingerprint 9F2A-4B1C")).toBeTruthy();
      expect(screen.getByText("Chrome on Windows")).toBeTruthy();
      expect(screen.getByText("9F2A-4B1C")).toBeTruthy();
      expect(screen.getByText(/Expires in \d+s/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Allow" }));

    await waitFor(() => {
      expect(spies.approvePairingRequest).toHaveBeenCalledWith({ requestId: "req-pair-42" });
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("rejects a pending pairing request when Reject is clicked", async () => {
    const { api, spies } = createApprovalTestApi({
      ...SAMPLE_PENDING,
      expiresAt: new Date(Date.now() + 55_000).toISOString(),
    });

    render(() => (
      <StaticI18nProvider locale="en">
        <PhonePairingApprovalModal api={api} />
      </StaticI18nProvider>
    ));

    const rejectBtn = await screen.findByRole("button", { name: "Reject" });
    fireEvent.click(rejectBtn);

    await waitFor(() => {
      expect(spies.rejectPairingRequest).toHaveBeenCalledWith({ requestId: "req-pair-42" });
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});
