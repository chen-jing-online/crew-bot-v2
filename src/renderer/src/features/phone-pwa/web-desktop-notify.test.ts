import { describe, expect, it, vi } from "vitest";
import {
  createWebDesktopNotifier,
  DEFAULT_WEB_TITLE,
  type DocumentNotifyLike,
  formatWebDocumentTitle,
  type NotificationConstructorLike,
  type NotificationInstanceLike,
} from "./web-desktop-notify";

function createFakeDocument(hiddenInitial = false) {
  let hidden = hiddenInitial;
  const listeners = new Set<() => void>();
  const doc: DocumentNotifyLike & {
    setHidden(next: boolean): void;
  } = {
    title: DEFAULT_WEB_TITLE,
    get hidden() {
      return hidden;
    },
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
    setHidden(next: boolean) {
      hidden = next;
      for (const fn of [...listeners]) fn();
    },
  };
  return doc;
}

function createFakeNotificationClass(permission: NotificationPermission) {
  const created: Array<{
    title: string;
    options?: NotificationOptions;
    instance: NotificationInstanceLike & { closeSpy: ReturnType<typeof vi.fn> };
  }> = [];

  class FakeNotification implements NotificationInstanceLike {
    static readonly permission: NotificationPermission = permission;
    onclick: ((ev: Event) => unknown) | null = null;
    readonly closeSpy = vi.fn();

    constructor(title: string, options?: NotificationOptions) {
      created.push({ title, ...(options ? { options } : {}), instance: this });
    }

    close(): void {
      this.closeSpy();
    }
  }

  const ctor: NotificationConstructorLike = FakeNotification;
  return { FakeNotification: ctor, created };
}

describe("web-desktop-notify", () => {
  it("formats document title as (N) crew bot only while hidden with unread items", () => {
    expect(formatWebDocumentTitle(0, true)).toBe("crew bot");
    expect(formatWebDocumentTitle(3, false)).toBe("crew bot");
    expect(formatWebDocumentTitle(3, true)).toBe("(3) crew bot");
  });

  it("updates and restores document.title across visibilitychange events", () => {
    const doc = createFakeDocument(false);
    const notifier = createWebDesktopNotifier({ documentRef: doc, NotificationImpl: null });

    notifier.syncTitle(2);
    expect(doc.title).toBe("crew bot");

    doc.setHidden(true);
    expect(doc.title).toBe("(2) crew bot");

    notifier.syncTitle(5);
    expect(doc.title).toBe("(5) crew bot");

    doc.setHidden(false);
    expect(doc.title).toBe("crew bot");

    notifier.dispose();
  });

  it("dispatches deduplicated native Notification when hidden & granted, and focuses + navigates on click", () => {
    const doc = createFakeDocument(true);
    const { FakeNotification, created } = createFakeNotificationClass("granted");
    const focus = vi.fn();
    const onNavigate = vi.fn();

    const notifier = createWebDesktopNotifier({
      documentRef: doc,
      windowRef: { focus, location: { hash: "" } },
      NotificationImpl: FakeNotification,
      onNavigate,
    });

    const first = notifier.notifyIfHidden({
      kind: "approval",
      dedupeKey: "approval:req-1",
      title: "Approval needed · Researcher",
      body: "bun run deploy",
      agentId: "agent-1",
    });
    expect(first).not.toBeNull();
    expect(created).toHaveLength(1);
    expect(created[0]?.title).toBe("Approval needed · Researcher");
    expect(created[0]?.options?.body).toBe("bun run deploy");

    // Duplicate key is ignored while unresolved.
    const dup = notifier.notifyIfHidden({
      kind: "approval",
      dedupeKey: "approval:req-1",
      title: "Approval needed · Researcher",
      agentId: "agent-1",
    });
    expect(dup).toBeNull();
    expect(created).toHaveLength(1);

    // Click focuses the window, navigates to `#/agent/<id>`, and closes the notification.
    created[0]?.instance.onclick?.call(created[0].instance, new Event("click"));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("agent-1", "#/agent/agent-1");
    expect(created[0]?.instance.closeSpy).toHaveBeenCalledTimes(1);

    notifier.dispose();
  });

  it("does not dispatch Notification when tab is visible or permission is not granted", () => {
    const visibleDoc = createFakeDocument(false);
    const { FakeNotification: GrantedCtor, created: grantedList } = createFakeNotificationClass("granted");
    const visibleNotifier = createWebDesktopNotifier({
      documentRef: visibleDoc,
      NotificationImpl: GrantedCtor,
    });
    expect(
      visibleNotifier.notifyIfHidden({
        kind: "question",
        dedupeKey: "question:q1",
        title: "Question waiting · Builder",
        agentId: "agent-2",
      }),
    ).toBeNull();
    expect(grantedList).toHaveLength(0);
    visibleNotifier.dispose();

    const hiddenDoc = createFakeDocument(true);
    const { FakeNotification: DeniedCtor, created: deniedList } = createFakeNotificationClass("denied");
    const deniedNotifier = createWebDesktopNotifier({
      documentRef: hiddenDoc,
      NotificationImpl: DeniedCtor,
    });
    expect(
      deniedNotifier.notifyIfHidden({
        kind: "takeover",
        dedupeKey: "takeover:t1",
        title: "Browser takeover needed · Researcher",
        agentId: "agent-1",
      }),
    ).toBeNull();
    expect(deniedList).toHaveLength(0);
    deniedNotifier.dispose();
  });
});
