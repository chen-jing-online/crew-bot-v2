export const DEFAULT_WEB_TITLE = "crew bot";

export type HighPriorityNotifyKind = "approval" | "question" | "takeover";

export interface DocumentNotifyLike {
  title: string;
  readonly hidden: boolean;
  addEventListener?(type: "visibilitychange", listener: () => void): void;
  removeEventListener?(type: "visibilitychange", listener: () => void): void;
}

export interface WindowNotifyLike {
  focus?(): void;
  location?: { hash: string };
}

export interface NotificationInstanceLike {
  onclick: ((ev: Event) => unknown) | null;
  close?(): void;
}

export interface NotificationConstructorLike {
  readonly permission: NotificationPermission;
  new (title: string, options?: NotificationOptions): NotificationInstanceLike;
}

export interface WebDesktopNotificationPayload {
  readonly kind: HighPriorityNotifyKind;
  readonly dedupeKey: string;
  readonly title: string;
  readonly body?: string;
  readonly agentId: string;
}

export interface WebDesktopNotifierOptions {
  baseTitle?: string;
  documentRef?: DocumentNotifyLike | null;
  windowRef?: WindowNotifyLike | null;
  NotificationImpl?: NotificationConstructorLike | null;
  onNavigate?: (agentId: string, hash: string) => void;
}

export interface WebDesktopNotifier {
  syncTitle(unreadCount: number): string;
  notifyIfHidden(payload: WebDesktopNotificationPayload): NotificationInstanceLike | null;
  clearDedupeKey(dedupeKey: string): void;
  reset(): void;
  dispose(): void;
}

export function formatWebDocumentTitle(unreadCount: number, hidden: boolean, baseTitle = DEFAULT_WEB_TITLE): string {
  const normalized = Number.isFinite(unreadCount) ? Math.max(0, Math.floor(unreadCount)) : 0;
  if (hidden && normalized > 0) {
    return `(${normalized}) ${baseTitle}`;
  }
  return baseTitle;
}

export function syncWebDocumentTitle(
  unreadCount: number,
  options: { documentRef?: Pick<Document, "title" | "hidden"> | null; baseTitle?: string } = {},
): string {
  const baseTitle = options.baseTitle ?? DEFAULT_WEB_TITLE;
  const doc =
    options.documentRef !== undefined ? options.documentRef : typeof document !== "undefined" ? document : null;
  const next = formatWebDocumentTitle(unreadCount, Boolean(doc?.hidden), baseTitle);
  if (doc) {
    doc.title = next;
  }
  return next;
}

function resolveNotificationCtor(override?: NotificationConstructorLike | null): NotificationConstructorLike | null {
  if (override !== undefined) return override;
  if (typeof window === "undefined" || !("Notification" in window) || typeof Notification === "undefined") {
    return null;
  }
  return Notification;
}

/**
 * Manages desktop-browser unread title badge (`(N) crew bot` while hidden, `crew bot` when visible)
 * and native `Notification` alerts for high-priority approval, question, and browser-takeover events.
 */
export function createWebDesktopNotifier(options: WebDesktopNotifierOptions = {}): WebDesktopNotifier {
  const baseTitle = options.baseTitle ?? DEFAULT_WEB_TITLE;
  const doc: DocumentNotifyLike | null =
    options.documentRef !== undefined ? options.documentRef : typeof document !== "undefined" ? document : null;
  const win: WindowNotifyLike | null =
    options.windowRef !== undefined ? options.windowRef : typeof window !== "undefined" ? window : null;

  const seenKeys = new Set<string>();
  const activeNotifications = new Set<NotificationInstanceLike>();
  let lastUnreadCount = 0;
  let disposed = false;

  const applyTitle = (): string => {
    const next = formatWebDocumentTitle(lastUnreadCount, Boolean(doc?.hidden), baseTitle);
    if (doc) {
      doc.title = next;
    }
    return next;
  };

  const closeActiveNotifications = (): void => {
    for (const notif of activeNotifications) {
      try {
        notif.close?.();
      } catch {
        // Ignore close errors from browser notification objects.
      }
    }
    activeNotifications.clear();
  };

  const handleVisibilityChange = (): void => {
    if (disposed) return;
    applyTitle();
    if (!doc?.hidden) {
      closeActiveNotifications();
    }
  };

  doc?.addEventListener?.("visibilitychange", handleVisibilityChange);

  return {
    syncTitle(unreadCount: number): string {
      lastUnreadCount = unreadCount;
      return applyTitle();
    },

    notifyIfHidden(payload: WebDesktopNotificationPayload): NotificationInstanceLike | null {
      if (disposed || !doc?.hidden) return null;
      const NotificationCtor = resolveNotificationCtor(options.NotificationImpl);
      if (NotificationCtor?.permission !== "granted") return null;
      if (seenKeys.has(payload.dedupeKey)) return null;

      seenKeys.add(payload.dedupeKey);
      let instance: NotificationInstanceLike;
      try {
        instance = new NotificationCtor(payload.title, {
          ...(payload.body ? { body: payload.body } : {}),
          tag: payload.dedupeKey,
        });
      } catch {
        return null;
      }

      activeNotifications.add(instance);
      const targetHash = `#/agent/${encodeURIComponent(payload.agentId)}`;
      instance.onclick = () => {
        try {
          win?.focus?.();
        } catch {
          // Ignore focus restrictions in background tabs.
        }
        if (options.onNavigate) {
          options.onNavigate(payload.agentId, targetHash);
        } else if (win?.location) {
          win.location.hash = targetHash;
        }
        activeNotifications.delete(instance);
        try {
          instance.close?.();
        } catch {
          // Ignore close errors.
        }
      };

      return instance;
    },

    clearDedupeKey(dedupeKey: string): void {
      seenKeys.delete(dedupeKey);
    },

    reset(): void {
      seenKeys.clear();
      closeActiveNotifications();
      lastUnreadCount = 0;
      applyTitle();
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      doc?.removeEventListener?.("visibilitychange", handleVisibilityChange);
      closeActiveNotifications();
      seenKeys.clear();
      lastUnreadCount = 0;
      if (doc) {
        doc.title = baseTitle;
      }
    },
  };
}
