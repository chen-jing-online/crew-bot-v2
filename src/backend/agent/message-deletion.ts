import type { ConversationMessage, ConversationSnapshot, DeleteConversationMessageInput } from "@crewbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentStore } from "../agent-store";
import type { MailboxStore } from "../mailbox-store";
import { type MessageDeleteAccess, MessageDeleteRefused } from "../message-delete";
import { type StoredStateFailure, storedSync } from "../stored-state-effects";
import type { ConversationRuntime } from "./conversation-runtime";

export interface MessageDeletionOptions {
  store: AgentStore;
  mailbox: MailboxStore;
  conversation: ConversationRuntime;
}

/** The event that records the delete of one shown message. */
const MESSAGE_DELETED_EVENT = "conversation.message-deleted";

interface DeletionTarget {
  agentId: string;
  threadId: string;
  snapshot: ConversationSnapshot;
  message: ConversationMessage;
}

/**
 * Owns the delete of one shown message from an agent's own chat. It checks who may delete the
 * message and that no running work uses it, removes the mailbox copy with its files, then records
 * the delete with the conversation change, so no later sync, import or replay brings the message
 * back. The provider session can still hold the message: crew bot does not change it.
 *
 * It never imports the agent service facade.
 */
export class MessageDeletion {
  readonly #store: AgentStore;
  readonly #mailbox: MailboxStore;
  readonly #conversation: ConversationRuntime;

  constructor(options: MessageDeletionOptions) {
    this.#store = options.store;
    this.#mailbox = options.mailbox;
    this.#conversation = options.conversation;
  }

  /**
   * The mailbox copy goes first. When the conversation write fails after it, the message still shows,
   * and a second delete completes the work: the mailbox step then has nothing to remove.
   */
  readonly delete = Effect.fn("MessageDeletion.delete")(function* (
    this: MessageDeletion,
    input: DeleteConversationMessageInput,
    access: MessageDeleteAccess,
  ): Effect.fn.Return<void, MessageDeleteRefused | StoredStateFailure> {
    const target = yield* storedSync(() => this.#target(input));
    if (!target) return yield* new MessageDeleteRefused({ reason: "not-found" });
    const { agentId, threadId, snapshot, message } = target;
    if (!access.deleteAny && !sentBy(message, access.memberId))
      return yield* new MessageDeleteRefused({ reason: "forbidden" });
    if (this.#busy(snapshot, message)) return yield* new MessageDeleteRefused({ reason: "busy" });
    const mailbox = yield* this.#mailbox.deleteShownMessage(agentId, message.id);
    if (mailbox === "busy") return yield* new MessageDeleteRefused({ reason: "busy" });
    yield* storedSync(() => {
      // A turn can start while the mailbox step waits, so the write keeps the current active turn.
      // The read also loads the chat again when main evicted it, so the delete is published.
      // When the agent moved to another chat during the wait, the stored row of this thread decides.
      const current = this.#conversation.ensureSnapshot(agentId, threadId);
      const activeTurnId =
        current.threadId === threadId
          ? current.activeTurnId
          : this.#store.database.readConversationPage(agentId, threadId, { type: "latest" }, 1).activeTurnId;
      const revision = this.#store.database.persistConversationChanges({
        agentId,
        threadId,
        activeTurnId,
        changedMessages: [],
        deletedMessageIds: [message.id],
        eventType: MESSAGE_DELETED_EVENT,
        detail: { messageId: message.id },
      });
      const published = this.#conversation.forgetDeletedMessage(agentId, threadId, message.id, revision);
      if (published) this.#conversation.publishConversation(published);
    });
  }, Effect.uninterruptible);

  /** The thread and the shown message that the input names, or null when no shown message has the id. */
  #target(input: DeleteConversationMessageInput): DeletionTarget | null {
    const agent = this.#store.list().find((candidate) => candidate.id === input.agentId);
    if (!agent?.threadId) return null;
    const snapshot = this.#conversation.ensureSnapshot(agent.id, agent.threadId);
    const threadId = snapshot.threadId;
    if (!threadId) return null;
    const message =
      snapshot.messages.find((candidate) => candidate.id === input.messageId) ??
      this.#store.database.readConversationMessages(agent.id, threadId, [input.messageId])[0];
    return message ? { agentId: agent.id, threadId, snapshot, message } : null;
  }

  /** A message of the running turn, a message that streams, and a message that waits or runs in the queue. */
  #busy(snapshot: ConversationSnapshot, message: ConversationMessage): boolean {
    if (message.status === "streaming") return true;
    if (snapshot.activeTurnId !== null && message.turnId === snapshot.activeTurnId) return true;
    if (message.delivery && isActiveStatus(message.delivery.status)) return true;
    const delivery = this.#mailbox.getDelivery(message.id)?.delivery;
    return delivery !== undefined && isActiveStatus(delivery.status);
  }
}

function isActiveStatus(status: string): boolean {
  return status === "queued" || status === "starting" || status === "running";
}

/**
 * Whether this person sent the message. A null member is the user of this computer, whose messages
 * carry no member. A routine's message has the user's author, but no person sent it.
 */
function sentBy(message: ConversationMessage, memberId: string | null): boolean {
  return message.author === "user" && message.source !== "routine" && (message.senderMember?.id ?? null) === memberId;
}
