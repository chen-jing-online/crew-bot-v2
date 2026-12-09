import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { LocalAppState } from "../local-app-state";
import type { InboundMessage } from "../messaging-types";
import { QQAuthError, type QQClient, type QQClientHandlers, type QQInbound, type QQTarget } from "./qq-client";
import { qqDriver } from "./qq-driver";
import { QQ_DIRECT_THREAD, qqMessageEvent, qqPlainText, qqTargetOf } from "./qq-events";

function inbound(fields: Partial<QQInbound>): QQInbound {
  return {
    kind: "c2c",
    senderId: "user_a",
    content: "hello",
    messageId: "msg1",
    timestamp: "2026-11-18T01:00:00+08:00",
    ...fields,
  };
}

function message(result: ReturnType<typeof qqMessageEvent>): InboundMessage {
  if (result?.type !== "message") throw new Error(`expected a message, got ${result?.type ?? "null"}`);
  return result.message;
}

describe("qqMessageEvent", () => {
  it("makes a direct chat one conversation that answers the person", () => {
    const parsed = message(qqMessageEvent(inbound({}), new LocalAppState()));
    expect(parsed).toMatchObject({ platformChannelId: "c2c:user_a", threadKey: QQ_DIRECT_THREAD, isDirect: true });
    expect(qqTargetOf(parsed.platformChannelId)).toEqual({ scope: "c2c", targetId: "user_a" });
  });

  it("drops the robot's mention in a group and gives each person one conversation", () => {
    const parsed = message(
      qqMessageEvent(
        inbound({ kind: "group", groupOpenid: "grp1", content: "<@!123> what now?" }),
        new LocalAppState(),
      ),
    );
    expect(parsed).toMatchObject({ platformChannelId: "group:grp1", threadKey: "user_a", text: "what now?" });
  });

  it("keeps attachments and uses QQ's speech text for a voice message", () => {
    const parsed = message(
      qqMessageEvent(
        inbound({
          content: "",
          attachments: [
            { content_type: "image/png", url: "multimedia.nt.qq.com/x" },
            { content_type: "voice", url: "https://v", asr_refer_text: "turn on the lights" },
          ],
        }),
        new LocalAppState(),
      ),
    );
    expect(parsed.text).toBe("turn on the lights");
    expect(parsed.files).toMatchObject([{ url: "https://multimedia.nt.qq.com/x", mimeType: "image/png" }]);
  });

  it("ignores messages from bots", () => {
    expect(qqMessageEvent(inbound({ senderIsBot: true }), new LocalAppState())).toBeNull();
  });
});

describe("qqPlainText", () => {
  it("turns Markdown into plain text that keeps links and code text", () => {
    expect(qqPlainText("## Plan\n- **ship** it\nSee [docs](https://x.dev) and `npm test`")).toBe(
      "Plan\n• ship it\nSee docs (https://x.dev) and npm test",
    );
  });
});

class FakeClient implements QQClient {
  handlers: QQClientHandlers | null = null;
  readonly sent: Array<{ target: QQTarget; text: string }> = [];
  readonly recalled: string[] = [];
  stopped = false;
  verifyError: Error | null = null;
  async verify() {
    if (this.verifyError) throw this.verifyError;
  }
  start(handlers: QQClientHandlers) {
    this.handlers = handlers;
  }
  stop() {
    this.stopped = true;
  }
  async sendText(target: QQTarget, text: string) {
    this.sent.push({ target, text });
    return `out${this.sent.length}`;
  }
  async recall(_target: QQTarget, messageId: string) {
    this.recalled.push(messageId);
  }
  async sendFile() {}
}

describe("qqDriver", () => {
  it("replies to the newest message while QQ allows it, then sends active messages", async () => {
    const client = new FakeClient();
    const driver = qqDriver({ client: () => client });
    const credentials = { appId: "102000001", appSecret: "secret-1" };
    const adapter = driver.createAdapter(credentials, { rateLimited: () => {} });
    const identity = await Effect.runPromise(adapter.identify());
    const transport = driver.createTransport(credentials, identity);
    const messages: InboundMessage[] = [];
    const states: string[] = [];
    transport.start({ state: (state) => states.push(state), message: (m) => messages.push(m), action: () => {} });
    client.handlers?.ready();
    client.handlers?.message(inbound({}));
    expect(states).toEqual(["connecting", "connected"]);
    const [first] = messages;
    if (!first) throw new Error("no message");

    const status = await Effect.runPromise(adapter.post(first.target, { text: "Working on it…" }));
    await Effect.runPromise(adapter.postAnswer(first.target, "**Done.**", status));
    expect(client.sent.map((entry) => [entry.target.msgId, entry.text])).toEqual([
      ["msg1", "Working on it…"],
      ["msg1", "Done."],
    ]);
    expect(client.recalled).toEqual([status]);

    // Four replies use up QQ's reply budget for the message; the next post is an active message.
    await Effect.runPromise(adapter.post(first.target, { text: "3" }));
    await Effect.runPromise(adapter.post(first.target, { text: "4" }));
    await Effect.runPromise(adapter.post(first.target, { text: "5" }));
    expect(client.sent.at(-1)?.target.msgId).toBeUndefined();

    await Effect.runPromise(transport.stop());
    expect(client.stopped).toBe(true);
  });

  it("reports a refused AppID or AppSecret as an invalid token", async () => {
    const client = new FakeClient();
    client.verifyError = new QQAuthError("refused");
    const adapter = qqDriver({ client: () => client }).createAdapter(
      { appId: "102000001", appSecret: "bad-secret" },
      { rateLimited: () => {} },
    );
    const result = await Effect.runPromise(Effect.result(adapter.identify()));
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(String(result.failure.cause)).toContain("invalid_token");
  });
});
