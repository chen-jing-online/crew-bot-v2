import { createSignal, flush } from "solid-js";

export interface PendingChatKbRequest {
  kbId: string;
  nonce: number;
}

const [pendingChatKbSignal, setPendingChatKbSignal] = createSignal<PendingChatKbRequest | null>(null);

/** Reactive signal observed by the chat composer to mount a KB requested via "Add to chat". */
export const pendingChatKb = pendingChatKbSignal;

/** Schedules `kbId` to be mounted onto the active conversation composer. */
export function requestAttachKbToChat(kbId: string): void {
  flush(() => {
    setPendingChatKbSignal({ kbId, nonce: Date.now() });
  });
}

/** Consumes and clears the pending "Add to chat" KB request once mounted by the composer. */
export function consumePendingChatKb(): PendingChatKbRequest | null {
  const current = pendingChatKbSignal();
  if (current !== null) {
    flush(() => {
      setPendingChatKbSignal(null);
    });
  }
  return current;
}
