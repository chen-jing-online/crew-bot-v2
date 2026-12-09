import { describe, expect, it, vi } from "vitest";
import { type BroadcastChannelLike, createWebTabLock, type WebLockManagerLike, webHostLockName } from "./web-tab-lock";

function createInMemoryLockManager(): WebLockManagerLike {
  const held = new Set<string>();
  return {
    async request<T>(
      name: string,
      options: { mode?: "exclusive" | "shared"; ifAvailable?: boolean },
      callback: (lock: { name: string } | null) => Promise<T> | T,
    ): Promise<T> {
      if (held.has(name)) {
        if (options.ifAvailable) {
          return await callback(null);
        }
        throw new Error("Blocking wait not expected in unit test mock");
      }
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  };
}

function createBroadcastHub() {
  const channels = new Map<string, Set<(event: MessageEvent) => void>>();
  const postedMessages: Array<{ channel: string; data: unknown }> = [];

  const createChannel = (name: string): BroadcastChannelLike => {
    let listeners = channels.get(name);
    if (!listeners) {
      listeners = new Set();
      channels.set(name, listeners);
    }
    const ownListeners = new Set<(event: MessageEvent) => void>();

    const ch: BroadcastChannelLike = {
      postMessage(message: unknown) {
        postedMessages.push({ channel: name, data: message });
        const all = channels.get(name);
        if (!all) return;
        for (const fn of [...all]) {
          if (ownListeners.has(fn)) continue;
          fn(new MessageEvent("message", { data: message }));
        }
      },
      addEventListener(_type, listener) {
        ownListeners.add(listener);
        channels.get(name)?.add(listener);
      },
      removeEventListener(_type, listener) {
        ownListeners.delete(listener);
        channels.get(name)?.delete(listener);
      },
      close() {
        for (const fn of ownListeners) {
          channels.get(name)?.delete(fn);
        }
        ownListeners.clear();
      },
    };
    return ch;
  };

  return { createChannel, postedMessages };
}

describe("createWebTabLock", () => {
  it("enforces exclusive lock per host via navigator.locks and blocks a second tab", async () => {
    const locks = createInMemoryLockManager();
    const hub = createBroadcastHub();
    const requestSpy = vi.spyOn(locks, "request");

    const onAcquired1 = vi.fn();
    const onBlocked2 = vi.fn();

    const tab1 = createWebTabLock({
      hostId: "host-alpha",
      locks,
      createBroadcastChannel: hub.createChannel,
      tabId: "tab-1",
      onAcquired: onAcquired1,
    });
    const tab2 = createWebTabLock({
      hostId: "host-alpha",
      locks,
      createBroadcastChannel: hub.createChannel,
      tabId: "tab-2",
      onBlocked: onBlocked2,
    });

    expect(await tab1.acquire()).toBe(true);
    expect(tab1.state).toBe("owned");
    expect(onAcquired1).toHaveBeenCalledTimes(1);
    expect(requestSpy).toHaveBeenCalledWith(
      webHostLockName("host-alpha"),
      { mode: "exclusive", ifAvailable: true },
      expect.any(Function),
    );

    expect(await tab2.acquire()).toBe(false);
    expect(tab2.state).toBe("blocked");
    expect(onBlocked2).toHaveBeenCalledTimes(1);

    tab1.dispose();
    tab2.dispose();
  });

  it("transfers lock via BroadcastChannel takeover-request signal and calls onLost before releasing", async () => {
    const locks = createInMemoryLockManager();
    const hub = createBroadcastHub();
    const events: string[] = [];

    const tab1 = createWebTabLock({
      hostId: "host-beta",
      locks,
      createBroadcastChannel: hub.createChannel,
      tabId: "tab-1",
      onLost: () => {
        events.push("tab1:lost");
      },
    });
    const tab2 = createWebTabLock({
      hostId: "host-beta",
      locks,
      createBroadcastChannel: hub.createChannel,
      tabId: "tab-2",
      takeoverRetryMs: 5,
      onAcquired: () => {
        events.push("tab2:acquired");
      },
    });

    expect(await tab1.acquire()).toBe(true);
    expect(await tab2.acquire()).toBe(false);

    const tookOver = await tab2.requestTakeover();
    expect(tookOver).toBe(true);
    expect(tab1.state).toBe("blocked");
    expect(tab2.state).toBe("owned");
    expect(events).toEqual(["tab1:lost", "tab2:acquired"]);
    expect(hub.postedMessages).toEqual([
      {
        channel: "crewbot-host-lock:host-beta",
        data: {
          type: "takeover-request",
          hostId: "host-beta",
          requesterId: "tab-2",
        },
      },
    ]);

    tab1.dispose();
    tab2.dispose();
  });

  it("allows different hosts to hold independent locks simultaneously", async () => {
    const locks = createInMemoryLockManager();
    const hub = createBroadcastHub();

    const hostA = createWebTabLock({
      hostId: "host-A",
      locks,
      createBroadcastChannel: hub.createChannel,
    });
    const hostB = createWebTabLock({
      hostId: "host-B",
      locks,
      createBroadcastChannel: hub.createChannel,
    });

    expect(await hostA.acquire()).toBe(true);
    expect(await hostB.acquire()).toBe(true);

    hostA.dispose();
    hostB.dispose();
  });

  it("falls back gracefully to owned when navigator.locks is unavailable", async () => {
    const onAcquired = vi.fn();
    const tab = createWebTabLock({
      hostId: "host-fallback",
      locks: null,
      createBroadcastChannel: () => null,
      onAcquired,
    });

    expect(await tab.acquire()).toBe(true);
    expect(tab.state).toBe("owned");
    expect(onAcquired).toHaveBeenCalledTimes(1);
    tab.dispose();
  });
});
