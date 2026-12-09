import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";

export type WebTabLockState = "acquiring" | "owned" | "blocked";

export interface WebLockHandleLike {
  readonly name: string;
}

export interface WebLockManagerLike {
  request(
    name: string,
    options: { mode?: "exclusive" | "shared"; ifAvailable?: boolean },
    callback: (lock: WebLockHandleLike | null) => Promise<void> | void,
  ): Promise<unknown>;
}

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  addEventListener?(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener?(type: "message", listener: (event: MessageEvent) => void): void;
  onmessage?: ((event: MessageEvent) => void) | null;
}

export interface WebTabLockOptions {
  hostId: string;
  locks?: WebLockManagerLike | null;
  createBroadcastChannel?: (name: string) => BroadcastChannelLike | null;
  tabId?: string;
  takeoverTimeoutMs?: number;
  takeoverRetryMs?: number;
  onAcquired?: () => void;
  onBlocked?: () => void;
  onLost?: () => void;
}

export interface WebTabLockController {
  readonly hostId: string;
  readonly lockName: string;
  readonly state: WebTabLockState;
  acquire(): Promise<boolean>;
  requestTakeover(): Promise<boolean>;
  release(): void;
  dispose(): void;
}

const TAKEOVER_SIGNAL_TYPE = "takeover-request";

export function webHostLockName(hostId: string): string {
  return `crewbot-host:${hostId}`;
}

export function webHostChannelName(hostId: string): string {
  return `crewbot-host-lock:${hostId}`;
}

function generateTabId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveLockManager(override?: WebLockManagerLike | null): WebLockManagerLike | null {
  if (override !== undefined) return override;
  if (typeof navigator === "undefined" || !("locks" in navigator) || !navigator.locks) return null;
  return navigator.locks;
}

function openBroadcastChannel(
  name: string,
  factory?: (channelName: string) => BroadcastChannelLike | null,
): BroadcastChannelLike | null {
  if (factory) {
    try {
      return factory(name);
    } catch {
      return null;
    }
  }
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    return new BroadcastChannel(name);
  } catch {
    return null;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Enforces single-tab exclusivity per paired desktop host using the Web Locks API
 * (`navigator.locks.request("crewbot-host:<hostId>", { mode: "exclusive", ifAvailable: true })`).
 * `BroadcastChannel` is used solely to deliver a `"takeover-request"` signal so the owning tab
 * tears down its transport and releases its Web Lock for the requesting tab.
 */
export function createWebTabLock(options: WebTabLockOptions): WebTabLockController {
  const hostId = options.hostId;
  const lockName = webHostLockName(hostId);
  const channelName = webHostChannelName(hostId);
  const tabId = options.tabId ?? generateTabId();
  const locks = resolveLockManager(options.locks);
  const takeoverTimeoutMs = options.takeoverTimeoutMs ?? 2_000;
  const takeoverRetryMs = options.takeoverRetryMs ?? 20;

  let currentState: WebTabLockState = "acquiring";
  let releaseHold: (() => void) | null = null;
  let disposed = false;

  const channel = openBroadcastChannel(channelName, options.createBroadcastChannel);

  function releaseLockHold(): void {
    const releaseFn = releaseHold;
    releaseHold = null;
    releaseFn?.();
  }

  const handleChannelMessage = (event: MessageEvent): void => {
    if (disposed) return;
    const data = event.data;
    if (!isDynamicRecord(data)) return;
    if (data.type !== TAKEOVER_SIGNAL_TYPE) return;
    if (data.hostId !== hostId) return;
    if (isString(data.requesterId) && data.requesterId === tabId) return;

    if (currentState === "owned") {
      currentState = "blocked";
      // Tear down the owning tab's transport before yielding the Web Lock so the new tab never overlaps.
      options.onLost?.();
      releaseLockHold();
    }
  };

  if (channel) {
    if (typeof channel.addEventListener === "function") {
      channel.addEventListener("message", handleChannelMessage);
    } else {
      channel.onmessage = handleChannelMessage;
    }
  }

  async function tryAcquireExclusive(): Promise<boolean> {
    if (disposed) return false;
    if (currentState === "owned") return true;

    if (!locks) {
      currentState = "owned";
      options.onAcquired?.();
      return true;
    }

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (acquired: boolean): void => {
        if (settled) return;
        settled = true;
        resolve(acquired);
      };

      const requestPromise = locks.request(lockName, { mode: "exclusive", ifAvailable: true }, (lock) => {
        if (!lock || disposed) {
          if (!disposed) {
            currentState = "blocked";
            options.onBlocked?.();
          }
          finish(false);
          return;
        }

        const holdPromise = new Promise<void>((resolveHold) => {
          releaseHold = resolveHold;
        });
        currentState = "owned";
        options.onAcquired?.();
        finish(true);
        return holdPromise;
      });

      void requestPromise.catch(() => {
        if (!disposed && currentState !== "owned") {
          currentState = "owned";
          options.onAcquired?.();
          finish(true);
        } else {
          finish(false);
        }
      });
    });
  }

  return {
    get hostId() {
      return hostId;
    },
    get lockName() {
      return lockName;
    },
    get state() {
      return currentState;
    },
    async acquire(): Promise<boolean> {
      return tryAcquireExclusive();
    },
    async requestTakeover(): Promise<boolean> {
      if (disposed) return false;
      if (currentState === "owned") return true;

      try {
        channel?.postMessage({
          type: TAKEOVER_SIGNAL_TYPE,
          hostId,
          requesterId: tabId,
        });
      } catch {
        // Ignore broadcast failures if channel is closed or restricted.
      }

      if (!locks) {
        currentState = "owned";
        options.onAcquired?.();
        return true;
      }

      const deadline = Date.now() + takeoverTimeoutMs;
      while (!disposed) {
        const acquired = await tryAcquireExclusive();
        if (acquired) return true;
        if (Date.now() >= deadline) return false;
        await delay(takeoverRetryMs);
      }
      return false;
    },
    release(): void {
      releaseLockHold();
      if (currentState === "owned") {
        currentState = "blocked";
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      releaseLockHold();
      if (channel) {
        if (typeof channel.removeEventListener === "function") {
          channel.removeEventListener("message", handleChannelMessage);
        } else {
          channel.onmessage = null;
        }
        try {
          channel.close();
        } catch {
          // Ignore channel close errors on teardown.
        }
      }
    },
  };
}
