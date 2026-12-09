import { buildPairingFragment, type PairingFragmentPayload } from "@crewbot/phone-e2e";
import { describe, expect, it, vi } from "vitest";
import {
  type CredentialStorage,
  clearStoredCredentials,
  decodePairedHostCredentials,
  defaultMobileDeviceName,
  defaultWebDeviceName,
  detectClientDeviceType,
  detectClientOs,
  extractAndStripPairingFragment,
  normalizeLanBaseUrl,
  type PairedHostCredentials,
  PHONE_CREDENTIALS_STORAGE_KEY,
  readStoredCredentials,
  readStoredHostsState,
  removeStoredHostCredentials,
  saveStoredHostCredentials,
  setActiveStoredHostId,
  WEB_HOSTS_STORAGE_KEY,
  WEB_SESSION_HOSTS_STORAGE_KEY,
  writeStoredCredentials,
} from "./phone-credentials";

function createMemoryStorage(): CredentialStorage & {
  readonly map: Map<string, string>;
  readonly setItemSpy: ReturnType<typeof vi.fn>;
} {
  const map = new Map<string, string>();
  const setItemSpy = vi.fn((key: string, value: string) => {
    map.set(key, value);
  });
  return {
    map,
    setItemSpy,
    getItem: (key) => map.get(key) ?? null,
    setItem: setItemSpy,
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

const SAMPLE_PAYLOAD: PairingFragmentPayload = {
  v: 1,
  relayUrl: "https://relay.example.test",
  lanUrl: "http://192.168.1.42:18789",
  hostId: "host_id_16bytes_aa",
  hostName: "Studio Mac",
  remoteStatic: "remote_static_public_key_b64u",
  credential: "cb_pair_secret_token_1234",
};

const SAMPLE_CREDENTIALS: PairedHostCredentials = {
  deviceId: "dev_01",
  deviceToken: "cb_dev_token_abc",
  hostId: "host_id_16bytes_aa",
  hostName: "Studio Mac",
  remoteStatic: "remote_static_public_key_b64u",
  relayUrl: "https://relay.example.test",
  lanUrl: "http://192.168.1.42:18789",
  serverId: "srv_01",
  ownerAccountId: "acct_owner",
  pairedAt: 1_700_000_000_000,
};

const SECOND_HOST_TEMP: PairedHostCredentials = {
  deviceId: "dev_temp_02",
  deviceToken: "cb_dev_token_temp_02",
  hostId: "host_id_16bytes_bb",
  hostName: "Office Workstation",
  remoteStatic: "remote_static_public_key_bb",
  relayUrl: "wss://relay.example.test/v1/phone",
  serverId: "srv_02",
  ownerAccountId: "acct_owner_2",
  pairedAt: 1_700_000_100_000,
  deviceType: "browser",
  persistence: "temporary",
};

describe("extractAndStripPairingFragment", () => {
  it("parses #pair fragment and immediately strips the hash via history.replaceState", () => {
    const hash = buildPairingFragment(SAMPLE_PAYLOAD);
    const replaceState = vi.fn();
    const target = {
      location: {
        hash,
        pathname: "/mobile",
        search: "?lang=zh",
      },
      history: { replaceState },
    };

    const result = extractAndStripPairingFragment(target);

    expect(result.hadPairParam).toBe(true);
    expect(result.payload).toEqual(SAMPLE_PAYLOAD);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/mobile?lang=zh");
  });

  it("still scrubs malformed #pair fragments immediately", () => {
    const replaceState = vi.fn();
    const target = {
      location: {
        hash: "#pair=%%%not_valid_base64%%%",
        pathname: "/",
        search: "",
      },
      history: { replaceState },
    };

    const result = extractAndStripPairingFragment(target);

    expect(result.hadPairParam).toBe(true);
    expect(result.payload).toBeNull();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/");
  });

  it("ignores hashes without a pair parameter and leaves history untouched", () => {
    const replaceState = vi.fn();
    const target = {
      location: {
        hash: "#agents",
        pathname: "/",
        search: "",
      },
      history: { replaceState },
    };

    const result = extractAndStripPairingFragment(target);

    expect(result).toEqual({ payload: null, hadPairParam: false });
    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe("credential storage, v1->v2 migration, temporary isolation, and multi-host state", () => {
  it("round-trips paired host credentials and clears them cleanly", () => {
    const storage = createMemoryStorage();
    expect(readStoredCredentials(storage)).toBeNull();

    writeStoredCredentials(SAMPLE_CREDENTIALS, storage);
    expect(readStoredCredentials(storage)).toEqual(SAMPLE_CREDENTIALS);

    clearStoredCredentials(storage);
    expect(readStoredCredentials(storage)).toBeNull();
  });

  it("automatically migrates legacy v1 credentials to crewbot.web-client.hosts.v2 on first read", () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    local.setItem(PHONE_CREDENTIALS_STORAGE_KEY, JSON.stringify(SAMPLE_CREDENTIALS));

    const state = readStoredHostsState({ localStorage: local, sessionStorage: session });

    expect(state.activeHost).toEqual(SAMPLE_CREDENTIALS);
    expect(state.hosts).toEqual([SAMPLE_CREDENTIALS]);
    expect(local.getItem(PHONE_CREDENTIALS_STORAGE_KEY)).toBeNull();
    expect(local.getItem(WEB_HOSTS_STORAGE_KEY)).not.toBeNull();
    expect(session.setItemSpy).not.toHaveBeenCalled();
  });

  it("stores temporary devices exclusively in sessionStorage and NEVER writes to localStorage", () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();

    const state = saveStoredHostCredentials(SECOND_HOST_TEMP, {
      localStorage: local,
      sessionStorage: session,
    });

    expect(state.activeHost).toEqual(SECOND_HOST_TEMP);
    expect(local.setItemSpy).not.toHaveBeenCalled();
    expect(local.map.size).toBe(0);
    expect(session.getItem(WEB_SESSION_HOSTS_STORAGE_KEY)).not.toBeNull();
  });

  it("isolates multiple hosts across personal localStorage and temporary sessionStorage", () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const hostA: PairedHostCredentials = {
      ...SAMPLE_CREDENTIALS,
      deviceType: "browser",
      persistence: "personal",
    };

    saveStoredHostCredentials(hostA, { localStorage: local, sessionStorage: session });
    local.setItemSpy.mockClear();

    const withBoth = saveStoredHostCredentials(SECOND_HOST_TEMP, {
      localStorage: local,
      sessionStorage: session,
    });
    expect(withBoth.hosts).toHaveLength(2);
    expect(withBoth.activeHostId).toBe(SECOND_HOST_TEMP.hostId);
    expect(local.setItemSpy).not.toHaveBeenCalled();

    const switchedToA = setActiveStoredHostId(hostA.hostId, {
      localStorage: local,
      sessionStorage: session,
    });
    expect(switchedToA.activeHostId).toBe(hostA.hostId);

    const switchedToB = setActiveStoredHostId(SECOND_HOST_TEMP.hostId, {
      localStorage: local,
      sessionStorage: session,
    });
    expect(switchedToB.activeHostId).toBe(SECOND_HOST_TEMP.hostId);

    const afterRemovingA = removeStoredHostCredentials(hostA.hostId, {
      localStorage: local,
      sessionStorage: session,
    });
    expect(afterRemovingA.hosts).toEqual([SECOND_HOST_TEMP]);
    expect(afterRemovingA.activeHost).toEqual(SECOND_HOST_TEMP);
    expect(local.getItem(WEB_HOSTS_STORAGE_KEY)).toBeNull();
    expect(session.getItem(WEB_SESSION_HOSTS_STORAGE_KEY)).not.toBeNull();
  });

  it("returns null for corrupt JSON or missing required fields", () => {
    const storage = createMemoryStorage();
    storage.setItem(PHONE_CREDENTIALS_STORAGE_KEY, "{not-json");
    expect(readStoredCredentials(storage)).toBeNull();

    expect(decodePairedHostCredentials({ deviceId: "dev_1" })).toBeNull();
  });

  it("normalizes LAN base URLs and strips paths", () => {
    expect(normalizeLanBaseUrl("192.168.1.50:18789/foo")).toBe("http://192.168.1.50:18789");
    expect(normalizeLanBaseUrl("https://host.local:8443/mobile/")).toBe("https://host.local:8443");
    expect(normalizeLanBaseUrl("ftp://host.local")).toBeNull();
    expect(normalizeLanBaseUrl("")).toBeNull();
  });

  it("derives readable mobile and desktop web device names and client OS labels", () => {
    expect(defaultMobileDeviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(defaultMobileDeviceName("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)")).toBe("iPad");
    expect(defaultMobileDeviceName("Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro Build/AP3A)")).toBe("Pixel 9 Pro");
    expect(defaultMobileDeviceName("CustomAgent/1.0")).toBe("Mobile Browser");

    const winChrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
    const macSafari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15";
    const winEdge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Edg/131.0.0.0";
    expect(detectClientOs(winChrome)).toBe("Windows");
    expect(detectClientOs(macSafari)).toBe("macOS");
    expect(detectClientDeviceType(winChrome)).toBe("browser");
    expect(detectClientDeviceType("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("mobile");
    expect(defaultWebDeviceName(winChrome)).toBe("Chrome on Windows");
    expect(defaultWebDeviceName(macSafari)).toBe("Safari on macOS");
    expect(defaultWebDeviceName(winEdge)).toBe("Edge on Windows");
  });
});
