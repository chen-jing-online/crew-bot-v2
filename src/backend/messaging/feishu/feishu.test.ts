import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { LocalAppState } from "../local-app-state";
import type { InboundAction, InboundMessage } from "../messaging-types";
import { createFeishuApi, type FeishuApi, FeishuApiError } from "./feishu-api";
import { feishuDriver } from "./feishu-driver";
import { FEISHU_DIRECT_THREAD, feishuCardActionEvent, feishuMessageEvent, feishuResourceOf } from "./feishu-events";
import {
  FEISHU_CARD_CONTENT_ELEMENT_ID,
  feishuCardKitV2Content,
  feishuClassicCardContent,
  feishuPostContent,
  hasFeishuMention,
} from "./feishu-render";
import type { FeishuSocketHandlers } from "./feishu-transport";

const BOT = "ou_bot";

interface TestMessage {
  message_id?: string;
  chat_id?: string;
  chat_type?: string;
  root_id?: string;
  message_type?: string;
  content?: string;
  mentions?: unknown[];
}

function event(message: TestMessage, sender = "ou_alice") {
  return {
    sender: { sender_type: "user", sender_id: { open_id: sender } },
    message: { message_id: "om_1", chat_id: "oc_group", chat_type: "group", create_time: "1700000000000", ...message },
  };
}

function state(): LocalAppState {
  const value = new LocalAppState();
  value.botOpenId = BOT;
  value.botName = "School Bot";
  return value;
}

function message(result: ReturnType<typeof feishuMessageEvent>): InboundMessage {
  if (result?.type !== "message") throw new Error(`expected a message, got ${result?.type ?? "null"}`);
  return result.message;
}

describe("feishuMessageEvent", () => {
  it("turns a group mention into a message, drops the bot's mention and writes a person's as @open_id", () => {
    const parsed = message(
      feishuMessageEvent(
        event({
          message_type: "text",
          content: JSON.stringify({ text: "@_user_1 please ask @_user_2 about it" }),
          mentions: [
            { key: "@_user_1", id: { open_id: BOT }, name: "School Bot" },
            { key: "@_user_2", id: { open_id: "ou_bob" }, name: "Bob" },
          ],
        }),
        state(),
      ),
    );
    expect(parsed).toMatchObject({
      text: "please ask @ou_bob about it",
      mentionedUserIds: ["ou_bob"],
      threadKey: "om_1",
      target: { platformChannelId: "oc_group", replyThreadId: "om_1" },
      isDirect: false,
      requiresLink: false,
      dedupKey: "oc_group:om_1",
    });
  });

  it("ignores a group message that neither names the bot nor continues a conversation", () => {
    expect(
      feishuMessageEvent(event({ message_type: "text", content: JSON.stringify({ text: "hello all" }) }), state()),
    ).toBeNull();
  });

  it("keeps a reply in a conversation the bot is in, which counts only for a linked thread", () => {
    const app = state();
    app.rememberThread("om_root", "om_root");
    const parsed = message(
      feishuMessageEvent(
        event({
          message_id: "om_2",
          root_id: "om_root",
          message_type: "text",
          content: JSON.stringify({ text: "and?" }),
        }),
        app,
      ),
    );
    expect(parsed).toMatchObject({ threadKey: "om_root", requiresLink: true, target: { replyThreadId: "om_root" } });
  });

  it("makes a direct chat one conversation, and reads a post with its link and image", () => {
    const parsed = message(
      feishuMessageEvent(
        event({
          chat_id: "oc_dm",
          chat_type: "p2p",
          message_type: "post",
          content: JSON.stringify({
            title: "Report",
            content: [
              [
                { tag: "text", text: "see " },
                { tag: "a", text: "doc", href: "https://example.com" },
              ],
              [{ tag: "img", image_key: "img_1" }],
            ],
          }),
        }),
        state(),
      ),
    );
    expect(parsed.threadKey).toBe(FEISHU_DIRECT_THREAD);
    expect(parsed.target.replyThreadId).toBeNull();
    expect(parsed.text).toBe("Report\nsee [doc](https://example.com)");
    expect(parsed.files).toHaveLength(1);
    expect(feishuResourceOf(parsed.files[0] ?? { id: "", name: "", mimeType: "", size: 0, url: "" })).toEqual({
      type: "image",
      messageId: "om_1",
      key: "img_1",
    });
  });

  it("ignores messages from bots", () => {
    const value = event({ message_type: "text", content: JSON.stringify({ text: "hi" }) });
    value.sender.sender_type = "app";
    expect(feishuMessageEvent(value, state())).toBeNull();
  });

  it("answers the newest approval menu of the conversation with 1 or 2", () => {
    const app = state();
    app.rememberMenu("om_status", {
      chatId: "oc_dm",
      threadKey: FEISHU_DIRECT_THREAD,
      buttons: [
        { action: "accept", label: "Approve", token: "t-yes" },
        { action: "decline", label: "Deny", token: "t-no" },
      ],
    });
    const result = feishuMessageEvent(
      event({ chat_id: "oc_dm", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "2" }) }),
      app,
    );
    expect(result?.type).toBe("action");
    const action = result?.type === "action" ? (result.action satisfies InboundAction) : null;
    expect(action).toMatchObject({
      type: "approval",
      decision: "decline",
      token: "t-no",
      platformMessageId: "om_status",
    });
  });
});

describe("feishu render", () => {
  it("writes markdown in a post and mentions outside code", () => {
    const content = JSON.parse(feishuPostContent("hi @ou_bob, see `@ou_code`"));
    expect(content.zh_cn.content[0][0]).toEqual({
      tag: "md",
      text: 'hi <at user_id="ou_bob"></at>, see `@ou_code`',
    });
    expect(hasFeishuMention("ask @ou_bob")).toBe(true);
    expect(hasFeishuMention("`@ou_bob`")).toBe(false);
  });

  it("renders CardKit v2 and classic interactive cards with callback buttons and fallback hints", () => {
    const v2 = JSON.parse(
      feishuCardKitV2Content(
        {
          text: "Approve running `bun test` for @ou_bob?",
          buttons: [
            { action: "accept", label: "Approve", token: "tok-ok", style: "primary" },
            { action: "decline", label: "Deny", token: "tok-no", style: "danger" },
          ],
        },
        { streaming: false, fallbackHint: "Reply 1 to approve or 2 to deny" },
      ),
    );
    expect(v2.schema).toBe("2.0");
    expect(v2.header.template).toBe("orange");
    expect(v2.body.elements[0]).toEqual({
      tag: "markdown",
      element_id: FEISHU_CARD_CONTENT_ELEMENT_ID,
      content: 'Approve running `bun test` for <at user_id="ou_bob"></at>?',
    });
    expect(v2.body.elements[1].columns[0].elements[0].behaviors[0]).toEqual({
      type: "callback",
      value: { action: "accept", token: "tok-ok" },
    });

    const classic = JSON.parse(
      feishuClassicCardContent(
        {
          text: "Step 1",
          buttons: [{ action: "stop", label: "Stop", token: "tok-stop" }],
        },
        { fallbackHint: "Reply stop" },
      ),
    );
    expect(classic.header.template).toBe("blue");
    expect(classic.elements[1].tag).toBe("action");
    expect(classic.elements[1].actions[0].value).toEqual({ action: "stop", token: "tok-stop" });
  });
});

describe("feishuCardActionEvent", () => {
  it("resolves a CardKit v2 approval callback against the remembered menu", () => {
    const app = state();
    app.rememberMenu("om_card_1", {
      chatId: "oc_group",
      threadKey: "om_root",
      buttons: [
        { action: "accept", label: "Approve", token: "tok-yes" },
        { action: "decline", label: "Deny", token: "tok-no" },
      ],
    });
    const result = feishuCardActionEvent(
      {
        operator: { open_id: "ou_alice" },
        context: { open_message_id: "om_card_1", open_chat_id: "oc_group" },
        action: { value: { action: "accept", token: "tok-yes" } },
      },
      app,
    );
    expect(result).toEqual({
      type: "action",
      action: {
        type: "approval",
        decision: "accept",
        token: "tok-yes",
        actorId: "ou_alice",
        target: { platformChannelId: "oc_group", replyThreadId: "om_root" },
        platformMessageId: "om_card_1",
      },
    });
  });

  it("rejects tampered tokens that do not match the active menu", () => {
    const app = state();
    app.rememberMenu("om_card_1", {
      chatId: "oc_group",
      threadKey: "om_root",
      buttons: [{ action: "accept", label: "Approve", token: "tok-yes" }],
    });
    expect(
      feishuCardActionEvent(
        {
          operator: { open_id: "ou_alice" },
          context: { open_message_id: "om_card_1", open_chat_id: "oc_group" },
          action: { value: { action: "accept", token: "tok-wrong" } },
        },
        app,
      ),
    ).toBeNull();
  });
});

function fakeApi(overrides: Partial<FeishuApi> = {}): FeishuApi & { calls: string[] } {
  const calls: string[] = [];
  let next = 0;
  return {
    calls,
    bot: async () => ({ openId: BOT, name: "School Bot" }),
    send: async (chatId, type) => {
      calls.push(`send ${chatId} ${type}`);
      return `om_sent_${++next}`;
    },
    reply: async (id, type) => {
      calls.push(`reply ${id} ${type}`);
      return `om_sent_${++next}`;
    },
    update: async (id) => {
      calls.push(`update ${id}`);
    },
    remove: async (id) => {
      calls.push(`remove ${id}`);
    },
    addReaction: async (id, emoji) => {
      calls.push(`react ${id} ${emoji}`);
      return "r1";
    },
    removeReaction: async (id, reactionId) => {
      calls.push(`unreact ${id} ${reactionId}`);
    },
    chat: async (chatId) => ({ chatId, name: "Team", mode: "group" }),
    chats: async () => [{ chatId: "oc_group", name: "Team", mode: "group" }],
    userName: async () => "Alice",
    uploadFile: async () => "file_1",
    download: async () => undefined,
    ...overrides,
  };
}

describe("feishuDriver", () => {
  it("identifies the app, replies in a group conversation and edits the status post with the answer", async () => {
    const api = fakeApi();
    const driver = feishuDriver({ api: () => api });
    const adapter = driver.createAdapter({ appId: "cli_test12345", appSecret: "secret" }, { rateLimited: () => {} });
    const identity = await Effect.runPromise(adapter.identify());
    expect(identity).toMatchObject({ workspaceId: "cli_test12345", workspaceName: "School Bot", botUserId: BOT });
    const target = { platformChannelId: "oc_group", replyThreadId: "om_root" };
    const status = await Effect.runPromise(adapter.post(target, { text: "Working on it…" }));
    expect(api.calls).toContain("reply om_root post");
    const answer = await Effect.runPromise(adapter.postAnswer(target, "Done.", status));
    expect(answer).toBe(status);
    expect(api.calls).toContain(`update ${status}`);
    await Effect.runPromise(adapter.react(target, "om_root", "received", true));
    await Effect.runPromise(adapter.react(target, "om_root", "received", false));
    expect(api.calls).toContain("unreact om_root r1");
  });

  it("reports wrong credentials as an invalid token", async () => {
    const driver = feishuDriver({
      api: () =>
        fakeApi({
          bot: async () => {
            throw new FeishuApiError(10014, "app secret invalid", 400);
          },
        }),
    });
    const adapter = driver.createAdapter({ appId: "cli_test12345", appSecret: "bad" }, { rateLimited: () => {} });
    const result = await Effect.runPromise(Effect.result(adapter.identify()));
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(String(result.failure.cause)).toContain("invalid_token");
  });

  it("reports the long connection's state and passes each message once", async () => {
    const opened: FeishuSocketHandlers[] = [];
    const driver = feishuDriver({
      api: () => fakeApi(),
      socket: (_appId, _secret, given) => {
        opened.push(given);
        return { close: () => {} };
      },
    });
    const adapter = driver.createAdapter({ appId: "cli_test12345", appSecret: "s" }, { rateLimited: () => {} });
    const identity = await Effect.runPromise(adapter.identify());
    const transport = driver.createTransport({ appId: "cli_test12345", appSecret: "s" }, identity);
    const states: string[] = [];
    const messages: InboundMessage[] = [];
    transport.start({
      state: (value) => states.push(value),
      message: (value) => messages.push(value),
      action: () => {},
    });
    const open = opened[0];
    if (!open) throw new Error("no socket");
    open.ready();
    const dm = event({
      chat_id: "oc_dm",
      chat_type: "p2p",
      message_type: "text",
      content: JSON.stringify({ text: "hi" }),
    });
    open.message(dm);
    open.message(dm);
    expect(states).toEqual(["connecting", "connected"]);
    expect(messages).toHaveLength(1);
    await Effect.runPromise(transport.stop());
  });

  it("uses CardKit v2 for live step progress and streams element updates, then finalizes in place", async () => {
    const streamed: Array<{ cardId: string; elementId: string; content: string; seq: number }> = [];
    const updatedCards: Array<{ cardId: string; seq: number; cardJson: string }> = [];
    const api = fakeApi({
      createCardKit: async (cardJson) => {
        api.calls.push(`createCardKit ${JSON.parse(cardJson).schema}`);
        return "card_v2_1";
      },
      streamCardKitElement: async (cardId, elementId, content, seq) => {
        api.calls.push(`stream ${cardId}#${seq}`);
        streamed.push({ cardId, elementId, content, seq });
      },
      updateCardKit: async (cardId, cardJson, seq) => {
        api.calls.push(`updateCardKit ${cardId}#${seq}`);
        updatedCards.push({ cardId, seq, cardJson });
      },
      patchCard: async (id) => {
        api.calls.push(`patchCard ${id}`);
      },
    });
    const driver = feishuDriver({ api: () => api });
    const adapter = driver.createAdapter({ appId: "cli_ck_1", appSecret: "s" }, { rateLimited: () => {} });
    const target = { platformChannelId: "oc_group", replyThreadId: "om_root" };
    const stopButtons = [{ action: "stop" as const, label: "Stop", token: "tok-stop" }];

    const id = await Effect.runPromise(adapter.post(target, { text: "Working...", buttons: stopButtons }));
    expect(api.calls).toContain("createCardKit 2.0");
    expect(api.calls).toContain("reply om_root interactive");

    await Effect.runPromise(adapter.edit(target, id, { text: "Step 1: reading files", buttons: stopButtons }));
    await Effect.runPromise(adapter.edit(target, id, { text: "Step 2: running tests", buttons: stopButtons }));
    expect(streamed).toEqual([
      { cardId: "card_v2_1", elementId: FEISHU_CARD_CONTENT_ELEMENT_ID, content: "Step 1: reading files", seq: 2 },
      { cardId: "card_v2_1", elementId: FEISHU_CARD_CONTENT_ELEMENT_ID, content: "Step 2: running tests", seq: 3 },
    ]);

    const finalId = await Effect.runPromise(adapter.postAnswer(target, "All checks passed.", id));
    expect(finalId).toBe(id);
    expect(updatedCards).toHaveLength(1);
    expect(updatedCards[0]?.seq).toBe(4);
    const finalizedCard = JSON.parse(updatedCards[0]?.cardJson ?? "{}");
    expect(finalizedCard.config.streaming_mode).toBeUndefined();
  });

  it("falls back from CardKit v2 to classic interactive card on permission error without losing approval buttons", async () => {
    const sentPayloads: Array<{ type: string; content: string }> = [];
    const actions: InboundAction[] = [];
    const opened: FeishuSocketHandlers[] = [];
    const api = fakeApi({
      send: async (chatId, type, content) => {
        api.calls.push(`send ${chatId} ${type}`);
        sentPayloads.push({ type, content });
        return "om_classic_1";
      },
      createCardKit: async () => {
        api.calls.push("createCardKit");
        throw new FeishuApiError(99991672, "no cardkit permission", 403);
      },
      patchCard: async (id) => {
        api.calls.push(`patchCard ${id}`);
      },
    });
    const driver = feishuDriver({
      api: () => api,
      socket: (_appId, _secret, given) => {
        opened.push(given);
        return { close: () => {} };
      },
    });
    const adapter = driver.createAdapter({ appId: "cli_ck_perm", appSecret: "s" }, { rateLimited: () => {} });
    const identity = await Effect.runPromise(adapter.identify());
    const transport = driver.createTransport({ appId: "cli_ck_perm", appSecret: "s" }, identity);
    transport.start({
      state: () => {},
      message: () => {},
      action: (value) => actions.push(value),
    });

    const target = { platformChannelId: "oc_dm", replyThreadId: null };
    const approvalButtons = [
      { action: "accept" as const, label: "Approve", token: "tok-yes", style: "primary" as const },
      { action: "decline" as const, label: "Deny", token: "tok-no", style: "danger" as const },
    ];
    const msgId = await Effect.runPromise(adapter.post(target, { text: "Run command?", buttons: approvalButtons }));
    expect(msgId).toBe("om_classic_1");
    expect(api.calls).toEqual(["createCardKit", "send oc_dm interactive"]);
    const card = JSON.parse(sentPayloads[0]?.content ?? "{}");
    expect(card.elements[1].tag).toBe("action");
    expect(card.elements[1].actions).toHaveLength(2);

    // Clicking the classic card button still fires the approval action through the transport.
    opened[0]?.cardAction?.({
      operator: { open_id: "ou_alice" },
      context: { open_message_id: "om_classic_1", open_chat_id: "oc_dm" },
      action: { value: { action: "accept", token: "tok-yes" } },
    });
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ type: "approval", decision: "accept", token: "tok-yes" });

    // Resolving the approval edits the classic card in place via patchCard.
    await Effect.runPromise(adapter.edit(target, msgId, { text: "Approved." }));
    expect(api.calls).toContain("patchCard om_classic_1");
    await Effect.runPromise(transport.stop());
  });

  it("gracefully falls back from failed CardKit stream/patch to post without losing buttons or crashing turns", async () => {
    const rateLimits: string[] = [];
    const sentPayloads: Array<{ type: string; content: string }> = [];
    const api = fakeApi({
      send: async (chatId, type, content) => {
        api.calls.push(`send ${chatId} ${type}`);
        sentPayloads.push({ type, content });
        return `om_${sentPayloads.length}`;
      },
      createCardKit: async () => "card_v2_fail",
      streamCardKitElement: async () => {
        api.calls.push("stream_fail");
        throw new FeishuApiError(300300, "invalid cardkit schema", 400);
      },
      updateCardKit: async () => {
        api.calls.push("updateCardKit_fail");
        throw new FeishuApiError(300300, "invalid cardkit schema", 400);
      },
      patchCard: async () => {
        api.calls.push("patchCard_fail");
        throw new FeishuApiError(230001, "cannot patch card", 400);
      },
    });
    const driver = feishuDriver({ api: () => api });
    const adapter = driver.createAdapter(
      { appId: "cli_ck_fallback", appSecret: "s" },
      { rateLimited: (at) => rateLimits.push(at) },
    );
    const target = { platformChannelId: "oc_dm", replyThreadId: null };
    const stopButtons = [{ action: "stop" as const, label: "Stop", token: "tok-stop" }];

    const id = await Effect.runPromise(adapter.post(target, { text: "Starting...", buttons: stopButtons }));
    // Edit 1: CardKit fails with schema error -> patchCard fails -> degrades cleanly to a single post.
    await Effect.runPromise(adapter.edit(target, id, { text: "Step 1", buttons: stopButtons }));
    expect(api.calls).toContain("stream_fail");
    expect(api.calls).toContain("patchCard_fail");
    expect(api.calls.filter((entry) => entry === "send oc_dm post")).toHaveLength(1);
    const fallbackPost = sentPayloads.find((item) => item.type === "post");
    expect(fallbackPost?.content).toContain("Step 1");

    // Edit 2: subsequent edits update the degraded post in place without spamming new messages.
    await Effect.runPromise(adapter.edit(target, id, { text: "Step 2", buttons: stopButtons }));
    expect(api.calls.filter((entry) => entry === "send oc_dm post")).toHaveLength(1);
    expect(api.calls).toContain("update om_2");

    // Rate-limited progress edit on a separate CardKit card keeps the card intact without crashing.
    const rateLimitedApi = fakeApi({
      createCardKit: async () => "card_v2_rl",
      streamCardKitElement: async () => {
        throw new FeishuApiError(99991400, "too many requests", 429);
      },
      patchCard: async () => {
        throw new FeishuApiError(99991400, "too many requests", 429);
      },
    });
    const rlAdapter = feishuDriver({ api: () => rateLimitedApi }).createAdapter(
      { appId: "cli_ck_rl", appSecret: "s" },
      { rateLimited: (at) => rateLimits.push(at) },
    );
    const rlId = await Effect.runPromise(rlAdapter.post(target, { text: "Working", buttons: stopButtons }));
    await Effect.runPromise(rlAdapter.edit(target, rlId, { text: "Step 1", buttons: stopButtons }));
    expect(rateLimits.length).toBeGreaterThan(0);
    // No duplicate post was sent during transient progress rate limit.
    expect(rateLimitedApi.calls.filter((entry) => entry.includes("send oc_dm post"))).toHaveLength(0);
  });
});

describe("createFeishuApi", () => {
  it("fetches a tenant token once and sends the message with it", async () => {
    const requests: Array<{ url: string; auth: string | null }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      requests.push({ url, auth: headers.get("Authorization") });
      if (url.endsWith("/tenant_access_token/internal"))
        return Response.json({ code: 0, tenant_access_token: "t-123", expire: 7200 });
      return Response.json({ code: 0, data: { message_id: "om_x" } });
    };
    const api = createFeishuApi("cli_test12345", "secret", fetchImpl);
    expect(await api.send("oc_1", "text", "{}")).toBe("om_x");
    expect(await api.send("oc_1", "text", "{}")).toBe("om_x");
    expect(requests.filter((request) => request.url.endsWith("/tenant_access_token/internal"))).toHaveLength(1);
    expect(requests.at(-1)?.auth).toBe("Bearer t-123");
  });

  it("fails with Feishu's code when the secret is wrong", async () => {
    const api = createFeishuApi("cli_test12345", "bad", async () =>
      Response.json({ code: 10014, msg: "app secret invalid" }),
    );
    await expect(api.bot()).rejects.toMatchObject({ feishuCode: 10014, invalidCredentials: true });
  });

  it("calls CardKit v2 create/update/stream and classic patchCard endpoints", async () => {
    const calls: Array<{ method: string; url: string; body: string | null }> = [];
    const api = createFeishuApi("cli_test12345", "secret", async (url, init) => {
      calls.push({
        method: init?.method ?? "GET",
        url,
        body: typeof init?.body === "string" ? init.body : null,
      });
      if (url.endsWith("/tenant_access_token/internal"))
        return Response.json({ code: 0, tenant_access_token: "t-ck", expire: 7200 });
      if (url.endsWith("/cardkit/v1/cards")) return Response.json({ code: 0, data: { card_id: "card_99" } });
      return Response.json({ code: 0, data: {} });
    });

    const cardId = await api.createCardKit?.('{"schema":"2.0"}');
    expect(cardId).toBe("card_99");
    await api.streamCardKitElement?.("card_99", FEISHU_CARD_CONTENT_ELEMENT_ID, "Step 1", 2);
    await api.updateCardKit?.("card_99", '{"schema":"2.0"}', 3);
    await api.patchCard?.("om_1", '{"elements":[]}');

    expect(calls.slice(1).map((item) => `${item.method} ${new URL(item.url).pathname}`)).toEqual([
      "POST /open-apis/cardkit/v1/cards",
      `PUT /open-apis/cardkit/v1/cards/card_99/elements/${FEISHU_CARD_CONTENT_ELEMENT_ID}/content`,
      "PUT /open-apis/cardkit/v1/cards/card_99",
      "PATCH /open-apis/im/v1/messages/om_1",
    ]);
  });
});
