import { createRoot, createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { createSidebarPreferences } from "./sidebar-preferences";

describe("sidebar-preferences pins settled state", () => {
  it("settles immediately when the scope does not sync pins", () => {
    createRoot((dispose) => {
      const [scope] = createSignal("local");
      const preferences = createSidebarPreferences({ scope });
      expect(preferences.sidebarPinsSettled()).toBe(true);
      dispose();
    });
  });

  it("stays unsettled until remote pin sync finishes, then resolves pins without jumping", async () => {
    let resolveRead:
      | ((snapshot: { items: { kind: "agent"; id: string }[]; updatedAt: string | null }) => void)
      | undefined;
    const readPromise = new Promise<{ items: { kind: "agent"; id: string }[]; updatedAt: string | null }>((resolve) => {
      resolveRead = resolve;
    });

    await new Promise<void>((done, fail) => {
      createRoot((dispose) => {
        const [scope] = createSignal("remote-1");
        const preferences = createSidebarPreferences({
          scope,
          sync: {
            supports: (serverId) => serverId === "remote-1",
            read: () => readPromise,
            set: async (_scope, items) => ({ items, updatedAt: "2026-01-01T00:00:00Z" }),
            seed: async (_scope, items) => ({ items, updatedAt: "2026-01-01T00:00:00Z" }),
          },
        });
        expect(preferences.sidebarPinsSettled()).toBe(false);
        const syncing = preferences.syncActiveServerPins();
        expect(preferences.sidebarPinsSettled()).toBe(false);
        resolveRead?.({ items: [{ kind: "agent", id: "research" }], updatedAt: "2026-01-01T00:00:00Z" });
        void syncing.then(() => {
          try {
            expect(preferences.sidebarPinsSettled()).toBe(true);
            expect(preferences.pinnedSidebarItems()).toEqual([{ kind: "agent", id: "research" }]);
            dispose();
            done();
          } catch (error) {
            dispose();
            fail(error);
          }
        });
      });
    });
  });

  it("settles even if remote pin sync fails so default selection can fall back", async () => {
    await new Promise<void>((done, fail) => {
      createRoot((dispose) => {
        const [scope] = createSignal("remote-2");
        const preferences = createSidebarPreferences({
          scope,
          sync: {
            supports: () => true,
            read: async () => {
              throw new Error("offline");
            },
            set: async (_scope, items) => ({ items, updatedAt: "2026-01-01T00:00:00Z" }),
            seed: async (_scope, items) => ({ items, updatedAt: "2026-01-01T00:00:00Z" }),
          },
        });
        expect(preferences.sidebarPinsSettled()).toBe(false);
        void preferences
          .syncActiveServerPins()
          .catch(() => undefined)
          .then(() => {
            try {
              expect(preferences.sidebarPinsSettled()).toBe(true);
              dispose();
              done();
            } catch (error) {
              dispose();
              fail(error);
            }
          });
      });
    });
  });
});
