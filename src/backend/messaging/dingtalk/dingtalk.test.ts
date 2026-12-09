import { EventEmitter } from "node:events";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { LocalAppState } from "../local-app-state";
import type { InboundAction, InboundMessage } from "../messaging-types";
import {
  createDingTalkApi,
  type DingTalkActionCard,
  type DingTalkApi,
  DingTalkApiError,
  type DingTalkDestination,
} from "./dingtalk-api";
import { dingtalkDriver } from "./dingtalk-driver";
import {
  DINGTALK_DIRECT_THREAD,
  dingtalkCardActionEvent,
  dingtalkDestination,
  dingtalkMessageEvent,
} from "./dingtalk-events";
import {
  DINGTALK_CARD_CALLBACK_TOPIC,
  DINGTALK_ROBOT_TOPIC,
  type DingTalkStreamHandlers,
  openDingTalkStream,
} from "./dingtalk-stream";

interface TestRobotMessage {
  msgId?: string;
  conversationId?: string;
  conversationType?: string;
  conversationTitle?: string;
  msgtype?: string;
  text?: { content: string };
  content?: unknown;
  atUsers?: unknown[];
}

function robotMessage(fields: TestRobotMessage) {
  return {
    msgId: "msg1",
    conversationId: "cid_group",
    conversationType: "2",
    conversationTitle: "Team",
    senderStaffId: "staff_alice",
    senderNick: "Alice",
    chatbotUserId: "bot_1",
    createAt: 1_700_000_000_000,
    msgtype: "text",
    text: { content: " what is the plan? " },
    ...fields,
  };
}

function message(result: ReturnType<typeof dingtalkMessageEvent>): InboundMessage {
  if (result?.type !== "message") throw new Error(`expected a message, got ${result?.type ?? "null"}`);
  return result.message;
}

describe("dingtalkMessageEvent", () => {
  it("gives each person in a group one conversation, and names the group", () => {
    const state = new LocalAppState();
    const parsed = message(dingtalkMessageEvent(robotMessage({}), state));
    expect(parsed).toMatchObject({
      platformChannelId: "cid_group",
      threadKey: "staff_alice",
      text: "what is the plan?",
      isDirect: false,
      requiresLink: false,
      authorId: "staff_alice",
    });
    expect(state.chatName("cid_group")).toBe("Team");
    expect(state.name("staff_alice")).toBe("Alice");
    expect(state.botOpenId).toBe("bot_1");
  });

  it("sends a direct chat back to the person by staff id", () => {
    const parsed = message(dingtalkMessageEvent(robotMessage({ conversationType: "1" }), new LocalAppState()));
    expect(parsed.threadKey).toBe(DINGTALK_DIRECT_THREAD);
    expect(dingtalkDestination(parsed.platformChannelId)).toEqual({ kind: "user", staffId: "staff_alice" });
  });

  it("reads a rich text message's text and pictures", () => {
    const parsed = message(
      dingtalkMessageEvent(
        robotMessage({
          msgtype: "richText",
          content: { richText: [{ text: "see this" }, { type: "picture", downloadCode: "code_1" }] },
        }),
        new LocalAppState(),
      ),
    );
    expect(parsed.text).toBe("see this");
    expect(parsed.files).toMatchObject([{ name: "image-1.png", url: "code_1" }]);
  });

  it("answers the newest approval menu with 1", () => {
    const state = new LocalAppState();
    state.rememberMenu("cid_group|key1", {
      chatId: "cid_group",
      threadKey: "staff_alice",
      buttons: [
        { action: "accept", label: "Approve", token: "t-yes" },
        { action: "decline", label: "Deny", token: "t-no" },
      ],
    });
    const result = dingtalkMessageEvent(robotMessage({ text: { content: "1" } }), state);
    expect(result).toMatchObject({ type: "action", action: { type: "approval", decision: "accept", token: "t-yes" } });
  });

  it("answers approval and stop menus even when group replies include an @mention prefix", () => {
    const state = new LocalAppState();
    state.botName = "crew bot";
    state.rememberMenu("cid_group|key1", {
      chatId: "cid_group",
      threadKey: "staff_alice",
      buttons: [
        { action: "accept", label: "Approve", token: "t-yes" },
        { action: "decline", label: "Deny", token: "t-no" },
        { action: "stop", label: "Stop", token: "t-stop" },
      ],
    });
    expect(dingtalkMessageEvent(robotMessage({ text: { content: "@crew bot 同意" } }), state)).toMatchObject({
      type: "action",
      action: { type: "approval", decision: "accept", token: "t-yes" },
    });
    expect(dingtalkMessageEvent(robotMessage({ text: { content: "@CrewBot 拒绝" } }), state)).toMatchObject({
      type: "action",
      action: { type: "approval", decision: "decline", token: "t-no" },
    });
    expect(dingtalkMessageEvent(robotMessage({ text: { content: "@CrewBot 停止" } }), state)).toMatchObject({
      type: "action",
      action: { type: "stop", token: "t-stop" },
    });
  });

  it("resolves interactive card callbacks and rejects forged tokens", () => {
    const state = new LocalAppState();
    state.rememberMenu("cid_group|card_1", {
      chatId: "cid_group",
      threadKey: "staff_alice",
      buttons: [
        { action: "accept", label: "Approve", token: "tok-yes" },
        { action: "decline", label: "Deny", token: "tok-no" },
      ],
    });
    const ok = dingtalkCardActionEvent(
      {
        userId: "staff_alice",
        outTrackId: "card_1",
        spaceId: "cid_group",
        spaceType: "IM_GROUP",
        content: JSON.stringify({ cardPrivateData: { params: { action: "decline", token: "tok-no" } } }),
      },
      state,
    );
    expect(ok).toEqual({
      type: "action",
      action: {
        type: "approval",
        decision: "decline",
        token: "tok-no",
        actorId: "staff_alice",
        target: { platformChannelId: "cid_group", replyThreadId: null },
        platformMessageId: "cid_group|card_1",
      },
    });
    expect(
      dingtalkCardActionEvent(
        {
          userId: "staff_alice",
          outTrackId: "card_1",
          spaceId: "cid_group",
          spaceType: "IM_GROUP",
          content: JSON.stringify({ cardPrivateData: { params: { action: "accept", token: "tok-forged" } } }),
        },
        state,
      ),
    ).toBeNull();
  });
});

function fakeApi(overrides: Partial<DingTalkApi> = {}): DingTalkApi & { calls: string[] } {
  const calls: string[] = [];
  let next = 0;
  const where = (to: DingTalkDestination) => (to.kind === "group" ? to.conversationId : to.staffId);
  return {
    calls,
    verify: async () => undefined,
    sendMarkdown: async (to, title) => {
      calls.push(`send ${where(to)} ${title}`);
      return `key${++next}`;
    },
    recall: async (to, key) => {
      calls.push(`recall ${where(to)} ${key}`);
    },
    download: async () => undefined,
    ...overrides,
  };
}

describe("dingtalkDriver", () => {
  it("posts Markdown, and replaces the status post by recalling it after the answer", async () => {
    const api = fakeApi();
    const adapter = dingtalkDriver({ api: () => api }).createAdapter(
      { clientId: "dingabc12345", clientSecret: "secret" },
      { rateLimited: () => {} },
    );
    const identity = await Effect.runPromise(adapter.identify());
    expect(identity.workspaceId).toBe("dingabc12345");
    const target = { platformChannelId: "cid_group", replyThreadId: null };
    const status = await Effect.runPromise(adapter.post(target, { text: "Working on it…" }));
    expect(status).toBe("cid_group|key1");
    await Effect.runPromise(adapter.postAnswer(target, "## Plan\nShip it.", status));
    expect(api.calls).toEqual(["send cid_group Working on it…", "send cid_group Plan", "recall cid_group key1"]);
  });

  it("coalesces rapid streaming edits to prevent rate-limit bursts and cancels pending flushes on postAnswer", async () => {
    vi.useFakeTimers();
    try {
      const streamed: Array<{ id: string; content: string; finished: boolean }> = [];
      const api = fakeApi({
        updateCard: async (id, content, finished) => {
          api.calls.push(`updateCard ${id} ${finished ? "final" : "stream"}`);
          streamed.push({ id, content, finished });
        },
      });
      const adapter = dingtalkDriver({ api: () => api, streamThrottleMs: 1_200 }).createAdapter(
        { clientId: "ding_throttle", clientSecret: "secret" },
        { rateLimited: () => {} },
      );
      const target = { platformChannelId: "cid_group", replyThreadId: null };
      const stopButtons = [{ action: "stop" as const, label: "Stop", token: "tok-stop" }];

      const status = await Effect.runPromise(adapter.post(target, { text: "Working...", buttons: stopButtons }));
      for (let step = 1; step <= 8; step++) {
        await Effect.runPromise(
          adapter.edit(target, status, { text: `Streaming token ${step}`, buttons: stopButtons }),
        );
      }
      // Rapid burst stays coalesced before the throttle window expires.
      expect(streamed).toHaveLength(0);

      // Advance past throttle window: exactly one coalesced trailing flush fires with the latest content.
      await vi.advanceTimersByTimeAsync(1_250);
      expect(streamed).toHaveLength(1);
      expect(streamed[0]?.content).toContain("Streaming token 8");
      expect(streamed[0]?.finished).toBe(false);

      // Another burst immediately followed by postAnswer cancels pending progress and flushes final answer promptly.
      await Effect.runPromise(adapter.edit(target, status, { text: "Stale intermediate token", buttons: stopButtons }));
      await Effect.runPromise(adapter.postAnswer(target, "Final complete answer.", status));
      await vi.advanceTimersByTimeAsync(1_500);
      expect(streamed).toHaveLength(1);
      expect(api.calls.at(-2)).toBe("send cid_group Final complete answer.");
      expect(api.calls.at(-1)).toBe("recall cid_group key1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses ActionCard for interactive approvals and gracefully falls back to Markdown on API failure", async () => {
    const cards: DingTalkActionCard[] = [];
    const api = fakeApi({
      sendActionCard: async (_to, card) => {
        api.calls.push(`actionCard ${card.title}`);
        cards.push(card);
        return "key_card_1";
      },
    });
    const opened: DingTalkStreamHandlers[] = [];
    const driver = dingtalkDriver({
      api: () => api,
      stream: (_id, _secret, handlers) => {
        opened.push(handlers);
        return { close: () => {} };
      },
    });
    const adapter = driver.createAdapter({ clientId: "ding_appr", clientSecret: "secret" }, { rateLimited: () => {} });
    const identity = await Effect.runPromise(adapter.identify());
    const transport = driver.createTransport({ clientId: "ding_appr", clientSecret: "secret" }, identity);
    const actions: InboundAction[] = [];
    transport.start({ state: () => {}, message: () => {}, action: (value) => actions.push(value) });

    const target = { platformChannelId: "user:staff_alice", replyThreadId: null };
    const approvalButtons = [
      { action: "accept" as const, label: "Approve", token: "tok-yes", style: "primary" as const },
      { action: "decline" as const, label: "Deny", token: "tok-no", style: "danger" as const },
    ];
    const msgId = await Effect.runPromise(adapter.post(target, { text: "Approve command?", buttons: approvalButtons }));
    expect(msgId).toBe("user:staff_alice|key_card_1");
    expect(cards).toHaveLength(1);
    expect(cards[0]?.buttons).toHaveLength(2);

    // Card callback over Stream resolves the approval action.
    opened[0]?.cardAction?.({
      userId: "staff_alice",
      outTrackId: "key_card_1",
      spaceType: "IM_SINGLE",
      content: JSON.stringify({ cardPrivateData: { params: { action: "accept", token: "tok-yes" } } }),
    });
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ type: "approval", decision: "accept", token: "tok-yes" });

    // Resolving approval flushes promptly and recalls old prompt.
    await Effect.runPromise(adapter.edit(target, msgId, { text: "Approved." }));
    expect(api.calls).toContain("send staff_alice Approved.");
    expect(api.calls).toContain("recall staff_alice key_card_1");
    await Effect.runPromise(transport.stop());

    // When ActionCard is rejected by permissions, falls back cleanly to Markdown with approval menu.
    const fallbackApi = fakeApi({
      sendActionCard: async () => {
        fallbackApi.calls.push("actionCard_denied");
        throw new DingTalkApiError("Forbidden.AccessDenied", "action card denied", 403);
      },
    });
    const fallbackAdapter = dingtalkDriver({ api: () => fallbackApi }).createAdapter(
      { clientId: "ding_fallback", clientSecret: "secret" },
      { rateLimited: () => {} },
    );
    const fbId = await Effect.runPromise(
      fallbackAdapter.post(target, { text: "Approve fallback?", buttons: approvalButtons }),
    );
    expect(fbId).toBe("user:staff_alice|key1");
    expect(fallbackApi.calls).toEqual(["actionCard_denied", "send staff_alice Approve fallback?"]);
  });
});

class FakeSocket extends EventEmitter {
  readonly sent: string[] = [];
  terminated = false;
  send(data: string) {
    this.sent.push(data);
  }
  terminate() {
    this.terminated = true;
    this.emit("close");
  }
}

describe("openDingTalkStream", () => {
  it("opens the gateway's socket, answers pings and robot messages, and passes each message on", async () => {
    const sockets: FakeSocket[] = [];
    const states: string[] = [];
    const messages: unknown[] = [];
    const handlers: DingTalkStreamHandlers = {
      connecting: () => states.push("connecting"),
      connected: () => states.push("connected"),
      reconnecting: () => states.push("reconnecting"),
      invalidCredentials: () => states.push("invalid"),
      message: (data) => messages.push(data),
    };
    const stream = openDingTalkStream("dingabc12345", "secret", handlers, {
      fetch: async () => Response.json({ endpoint: "wss://example.invalid/stream", ticket: "t 1" }),
      socket: (url) => {
        expect(url).toBe("wss://example.invalid/stream?ticket=t%201");
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const socket = sockets[0];
    if (!socket) throw new Error("no socket");
    socket.emit("open");
    socket.emit(
      "message",
      Buffer.from(JSON.stringify({ type: "SYSTEM", headers: { topic: "ping", messageId: "p1" }, data: "{}" })),
    );
    socket.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          type: "CALLBACK",
          headers: { topic: DINGTALK_ROBOT_TOPIC, messageId: "m1" },
          data: JSON.stringify({ msgId: "x" }),
        }),
      ),
    );
    expect(states).toEqual(["connecting", "connected"]);
    expect(messages).toEqual([{ msgId: "x" }]);
    expect(socket.sent.map((frame) => JSON.parse(frame).headers.messageId)).toEqual(["p1", "m1"]);
    stream.close();
    expect(socket.terminated).toBe(true);
    expect(states).toEqual(["connecting", "connected"]);
  });

  it("stops and reports wrong credentials", async () => {
    const states: string[] = [];
    openDingTalkStream(
      "dingabc12345",
      "bad",
      {
        connecting: () => states.push("connecting"),
        connected: () => states.push("connected"),
        reconnecting: () => states.push("reconnecting"),
        invalidCredentials: () => states.push("invalid"),
        message: () => {},
      },
      { fetch: async () => Response.json({ code: "invalidClientIdOrSecret" }, { status: 401 }) },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states).toEqual(["connecting", "invalid"]);
  });
});

describe("createDingTalkApi", () => {
  it("fetches an access token once and sends a group Markdown message with it", async () => {
    const requests: Array<{ url: string; token: string | null; body: string }> = [];
    const api = createDingTalkApi("dingabc12345", "secret", async (url, init) => {
      requests.push({
        url,
        token: new Headers(init?.headers).get("x-acs-dingtalk-access-token"),
        body: String(init?.body ?? ""),
      });
      if (url.endsWith("/v1.0/oauth2/accessToken")) return Response.json({ accessToken: "a-1", expireIn: 7200 });
      return Response.json({ processQueryKey: "pq-1" });
    });
    expect(await api.sendMarkdown({ kind: "group", conversationId: "cid_1" }, "Hi", "**hi**")).toBe("pq-1");
    await api.sendMarkdown({ kind: "user", staffId: "s1" }, "Hi", "hi");
    expect(requests.filter((request) => request.url.endsWith("/accessToken"))).toHaveLength(1);
    expect(requests[1]).toMatchObject({ token: "a-1" });
    expect(JSON.parse(requests[1]?.body ?? "{}")).toMatchObject({
      robotCode: "dingabc12345",
      openConversationId: "cid_1",
      msgKey: "sampleMarkdown",
    });
    expect(requests[2]?.url).toContain("/v1.0/robot/oToMessages/batchSend");
  });

  it("sends ActionCard2 messages, streams card updates, and subscribes to card callbacks", async () => {
    const requests: Array<{ method: string; url: string; body: string }> = [];
    const api = createDingTalkApi("dingabc12345", "secret", async (url, init) => {
      requests.push({
        method: init?.method ?? "GET",
        url,
        body: String(init?.body ?? "{}"),
      });
      if (url.endsWith("/v1.0/oauth2/accessToken")) return Response.json({ accessToken: "a-2", expireIn: 7200 });
      return Response.json({ processQueryKey: "pq-card" });
    });

    const key = await api.sendActionCard?.(
      { kind: "group", conversationId: "cid_1" },
      {
        title: "Approve",
        text: "Run command?",
        buttons: [
          { title: "Approve", actionURL: "dtmd://dingtalkclient/sendMessage?content=1" },
          { title: "Deny", actionURL: "dtmd://dingtalkclient/sendMessage?content=2" },
        ],
      },
    );
    expect(key).toBe("pq-card");
    expect(JSON.parse(requests[1]?.body ?? "{}").msgKey).toBe("sampleActionCard2");

    await api.updateCard?.("card_track_1", "Streaming content", true);
    expect(requests[2]?.method).toBe("PUT");
    expect(requests[2]?.url).toContain("/v1.0/card/streaming");
    expect(JSON.parse(requests[2]?.body ?? "{}")).toMatchObject({
      outTrackId: "card_track_1",
      content: "Streaming content",
      isFinalize: true,
    });

    const callbacks: unknown[] = [];
    const sockets: FakeSocket[] = [];
    const stream = openDingTalkStream(
      "dingabc12345",
      "secret",
      {
        connecting: () => {},
        connected: () => {},
        reconnecting: () => {},
        invalidCredentials: () => {},
        message: () => {},
        cardAction: (data) => callbacks.push(data),
      },
      {
        fetch: async () => Response.json({ endpoint: "wss://example.invalid/stream", ticket: "tk" }),
        socket: () => {
          const socket = new FakeSocket();
          sockets.push(socket);
          return socket;
        },
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    sockets[0]?.emit("open");
    sockets[0]?.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          type: "CALLBACK",
          headers: { topic: DINGTALK_CARD_CALLBACK_TOPIC, messageId: "cb1" },
          data: JSON.stringify({ userId: "u1", outTrackId: "card_1" }),
        }),
      ),
    );
    expect(callbacks).toEqual([{ userId: "u1", outTrackId: "card_1" }]);
    stream.close();
  });
});
