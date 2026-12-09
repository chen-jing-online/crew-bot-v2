interface SwExtendableEvent {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwPushMessageData {
  text(): string;
}

interface SwPushEvent extends SwExtendableEvent {
  readonly data: SwPushMessageData | null;
}

interface SwNotificationData {
  readonly agentId: string;
  readonly deepLink: string;
  readonly kind: string;
}

interface SwNotification {
  readonly data?: unknown;
  close(): void;
}

interface SwNotificationClickEvent extends SwExtendableEvent {
  readonly notification: SwNotification;
}

interface SwWindowClient {
  readonly url: string;
  focus(): Promise<unknown>;
  navigate?(url: string): Promise<unknown>;
  postMessage(message: { readonly type: "crewbot:navigate"; readonly hash: string; readonly agentId: string }): void;
}

interface SwClients {
  claim(): Promise<void>;
  matchAll(options: {
    readonly type: "window";
    readonly includeUncontrolled: boolean;
  }): Promise<readonly SwWindowClient[]>;
  openWindow(url: string): Promise<unknown>;
}

interface SwRegistration {
  showNotification(
    title: string,
    options: {
      readonly body: string;
      readonly icon: string;
      readonly badge: string;
      readonly tag: string;
      readonly data: SwNotificationData;
    },
  ): Promise<void>;
}

interface CrewBotServiceWorkerScope {
  readonly location: {
    readonly href: string;
    readonly origin: string;
  };
  readonly clients: SwClients;
  readonly registration: SwRegistration;
  skipWaiting(): Promise<void>;
  addEventListener(type: "install", listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: "activate", listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: "push", listener: (event: SwPushEvent) => void): void;
  addEventListener(type: "notificationclick", listener: (event: SwNotificationClickEvent) => void): void;
}

interface ParsedRecord {
  readonly [key: string]: unknown;
}

function isParsedRecord(value: unknown): value is ParsedRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isServiceWorkerScope(value: unknown): value is CrewBotServiceWorkerScope {
  if (!isParsedRecord(value)) return false;
  return (
    typeof value.skipWaiting === "function" &&
    typeof value.addEventListener === "function" &&
    isParsedRecord(value.clients) &&
    isParsedRecord(value.registration) &&
    isParsedRecord(value.location)
  );
}

function normalizeDeepLink(rawDeepLink: string, agentId: string): string {
  const trimmed = rawDeepLink.trim();
  if (trimmed.startsWith("#/")) {
    return trimmed;
  }
  if (agentId.length > 0) {
    return `#/agent/${encodeURIComponent(agentId)}`;
  }
  return "#/";
}

function parsePushPayload(rawText: string | null): {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly data: SwNotificationData;
} {
  let parsed: ParsedRecord | null = null;
  if (rawText && rawText.trim().length > 0) {
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }
    if (isParsedRecord(json)) {
      parsed = json;
    }
  }

  const title =
    typeof parsed?.title === "string" && parsed.title.trim().length > 0
      ? parsed.title.trim().slice(0, 128)
      : "crew bot";
  const body =
    typeof parsed?.body === "string" && parsed.body.trim().length > 0
      ? parsed.body.trim().slice(0, 256)
      : "Activity requires your attention.";
  const agentId = typeof parsed?.agentId === "string" ? parsed.agentId.trim().slice(0, 128) : "";
  const kind = typeof parsed?.kind === "string" ? parsed.kind.trim().slice(0, 64) : "alert";
  const rawDeepLink = typeof parsed?.deepLink === "string" ? parsed.deepLink : "";
  const deepLink = normalizeDeepLink(rawDeepLink, agentId);
  const tag = agentId.length > 0 ? `crewbot-${kind}-${agentId}` : `crewbot-${kind}`;

  return {
    title,
    body,
    tag,
    data: {
      agentId,
      deepLink,
      kind,
    },
  };
}

function extractClickData(rawData: unknown): SwNotificationData {
  if (!isParsedRecord(rawData)) {
    return { agentId: "", deepLink: "#/", kind: "alert" };
  }
  const agentId = typeof rawData.agentId === "string" ? rawData.agentId.trim().slice(0, 128) : "";
  const kind = typeof rawData.kind === "string" ? rawData.kind.trim().slice(0, 64) : "alert";
  const rawDeepLink = typeof rawData.deepLink === "string" ? rawData.deepLink : "";
  return {
    agentId,
    deepLink: normalizeDeepLink(rawDeepLink, agentId),
    kind,
  };
}

function registerServiceWorkerLifecycle(sw: CrewBotServiceWorkerScope): void {
  sw.addEventListener("install", (event) => {
    event.waitUntil(sw.skipWaiting());
  });

  sw.addEventListener("activate", (event) => {
    event.waitUntil(sw.clients.claim());
  });

  sw.addEventListener("push", (event) => {
    let rawText: string | null = null;
    try {
      rawText = event.data ? event.data.text() : null;
    } catch {
      rawText = null;
    }
    const resolved = parsePushPayload(rawText);
    event.waitUntil(
      sw.registration.showNotification(resolved.title, {
        body: resolved.body,
        icon: "./mobile-icons/icon-192.png",
        badge: "./mobile-icons/icon-192.png",
        tag: resolved.tag,
        data: resolved.data,
      }),
    );
  });

  sw.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const clickData = extractClickData(event.notification.data);
    const targetUrl = new URL(clickData.deepLink, sw.location.href).href;

    event.waitUntil(
      (async () => {
        const windowClients = await sw.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        const sameOriginClient = windowClients.find((client) => {
          try {
            return new URL(client.url).origin === sw.location.origin;
          } catch {
            return false;
          }
        });

        if (sameOriginClient) {
          if (typeof sameOriginClient.navigate === "function") {
            await sameOriginClient.navigate(targetUrl).catch(() => undefined);
          }
          sameOriginClient.postMessage({
            type: "crewbot:navigate",
            hash: clickData.deepLink,
            agentId: clickData.agentId,
          });
          await sameOriginClient.focus().catch(() => undefined);
          return;
        }

        await sw.clients.openWindow(targetUrl);
      })(),
    );
  });
}

function resolveServiceWorkerScope(value: unknown): CrewBotServiceWorkerScope | null {
  return isServiceWorkerScope(value) ? value : null;
}

const swScope = resolveServiceWorkerScope(globalThis);
if (swScope) {
  registerServiceWorkerLifecycle(swScope);
}

export {};
