import type { ContextEntry, MessageBody } from "./messaging-types";

/** What one app remembers of the messages it saw, across its chats. */
const RECENT_MESSAGES = 500;
/** The approval and stop posts whose numbered answers the transport still reads. */
const MENU_ENTRIES = 200;

interface RecentMessage extends ContextEntry {
  chatId: string;
  threadKey: string;
}

/** The buttons of one post, which the platform shows as a numbered menu. */
export interface LocalAppMenu {
  chatId: string;
  threadKey: string;
  buttons: NonNullable<MessageBody["buttons"]>;
}

/**
 * What the host knows of one app that this computer connects with its own credentials (Feishu,
 * DingTalk), in memory only: the bot's own id, the names of the people
 * and chats it saw, the messages it saw (the context of a conversation), the reactions it set and
 * the menus of its approval posts. The adapter and the transport of the app share it. A restart
 * forgets it, as for Telegram: the app reads no chat history.
 */
export class LocalAppState {
  /** The bot's own user id, for mention detection. Empty until known. */
  botOpenId = "";
  botName = "";
  readonly #names = new Map<string, string>();
  readonly #chatNames = new Map<string, string>();
  readonly #recent: RecentMessage[] = [];
  readonly #reactions = new Map<string, string>();
  readonly #menus = new Map<string, LocalAppMenu>();
  /** The conversation of each message the host saw or posted, so a reply finds it. */
  readonly #threads = new Map<string, string>();

  name(userId: string): string | null {
    return this.#names.get(userId) ?? null;
  }

  rememberName(userId: string, name: string): void {
    if (userId && name) this.#names.set(userId, name);
  }

  chatName(chatId: string): string | null {
    return this.#chatNames.get(chatId) ?? null;
  }

  rememberChatName(chatId: string, name: string): void {
    if (chatId && name) this.#chatNames.set(chatId, name);
  }

  knownChats(): Array<{ chatId: string; name: string }> {
    return [...this.#chatNames].map(([chatId, name]) => ({ chatId, name }));
  }

  threadOf(messageId: string): string | null {
    return this.#threads.get(messageId) ?? null;
  }

  rememberThread(messageId: string, threadKey: string): void {
    this.#threads.delete(messageId);
    this.#threads.set(messageId, threadKey);
    trim(this.#threads, RECENT_MESSAGES * 4);
  }

  rememberMessage(message: RecentMessage): void {
    if (this.#recent.some((entry) => entry.id === message.id)) return;
    this.#recent.push(message);
    this.rememberThread(message.id, message.threadKey);
    if (this.#recent.length > RECENT_MESSAGES) this.#recent.shift();
  }

  /** The messages of one conversation after `afterId` and before `beforeId`, oldest first. */
  history(chatId: string, threadKey: string, afterId: string | null, beforeId: string): ContextEntry[] {
    const inThread = this.#recent.filter((entry) => entry.chatId === chatId && entry.threadKey === threadKey);
    const end = inThread.findIndex((entry) => entry.id === beforeId);
    const start = afterId === null ? -1 : inThread.findIndex((entry) => entry.id === afterId);
    return inThread.slice(start + 1, end === -1 ? undefined : end).map(strip);
  }

  /** The newest messages of one conversation, or of the whole chat for null, oldest first. */
  recent(chatId: string, threadKey: string | null, limit: number): ContextEntry[] {
    return this.#recent
      .filter((entry) => entry.chatId === chatId && (threadKey === null || entry.threadKey === threadKey))
      .slice(-limit)
      .map(strip);
  }

  reaction(messageId: string, emojiType: string): string | null {
    return this.#reactions.get(`${messageId}:${emojiType}`) ?? null;
  }

  rememberReaction(messageId: string, emojiType: string, reactionId: string | null): void {
    const key = `${messageId}:${emojiType}`;
    this.#reactions.delete(key);
    if (reactionId) this.#reactions.set(key, reactionId);
    trim(this.#reactions, RECENT_MESSAGES);
  }

  menu(messageId: string): LocalAppMenu | null {
    return this.#menus.get(messageId) ?? null;
  }

  rememberMenu(messageId: string, menu: LocalAppMenu): void {
    this.#menus.delete(messageId);
    this.#menus.set(messageId, menu);
    trim(this.#menus, MENU_ENTRIES);
  }

  forgetMenu(messageId: string): void {
    this.#menus.delete(messageId);
  }

  /** The newest menu of one conversation. */
  latestMenu(chatId: string, threadKey: string): { messageId: string; menu: LocalAppMenu } | null {
    let found: { messageId: string; menu: LocalAppMenu } | null = null;
    for (const [messageId, menu] of this.#menus)
      if (menu.chatId === chatId && menu.threadKey === threadKey) found = { messageId, menu };
    return found;
  }
}

function strip({ chatId: _chatId, threadKey: _threadKey, ...entry }: RecentMessage): ContextEntry {
  return entry;
}

function trim<K, V>(map: Map<K, V>, limit: number): void {
  while (map.size > limit) {
    const oldest = map.keys().next();
    if (oldest.done) return;
    map.delete(oldest.value);
  }
}

/** The state of each app, by App ID, for one driver. */
export class LocalAppStates {
  readonly #apps = new Map<string, LocalAppState>();

  get(appId: string): LocalAppState {
    const existing = this.#apps.get(appId);
    if (existing) return existing;
    const created = new LocalAppState();
    this.#apps.set(appId, created);
    return created;
  }
}
