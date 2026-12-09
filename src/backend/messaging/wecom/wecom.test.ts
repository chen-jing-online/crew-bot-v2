import type { MessagingConnectionState } from "@crewbot/contracts/ipc";
import { WSAuthFailureError, type WsFrame } from "@wecom/aibot-node-sdk";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { LocalAppState } from "../local-app-state";
import type { InboundMessage } from "../messaging-types";
import { wecomDriver } from "./wecom-driver";
import { WECOM_DIRECT_THREAD, wecomMessageEvent, wecomResourceOf } from "./wecom-events";
import type { WeComClient, WeComClientHandlers } from "./wecom-session";

interface TestBody {
  msgid?: string;
  chatid?: string;
  chattype?: string;
  msgtype?: string;
  text?: { content: string };
  image?: { url: string; aeskey: string };
  mixed?: { msg_item: unknown[] };
}

function frame(body: TestBody, reqId = "req1"): WsFrame {
  return {
    cmd: "aibot_msg_callback",
    headers: { req_id: reqId },
    body: {
      msgid: "m1",
      aibotid: "bot",
      chattype: "single",
      from: { userid: "alice" },
      msgtype: "text",
      text: { content: "hello" },
      ...body,
    },
  };
}

function message(result: ReturnType<typeof wecomMessageEvent>): InboundMessage {
  if (result?.type !== "message") throw new Error(`expected a message, got ${result?.type ?? "null"}`);
  return result.message;
}

describe("wecomMessageEvent", () => {
  it("makes a direct chat one conversation that answers the person by user id", () => {
    const parsed = message(wecomMessageEvent(frame({}), new LocalAppState()));
    expect(parsed).toMatchObject({
      platformChannelId: "alice",
      threadKey: WECOM_DIRECT_THREAD,
      text: "hello",
      isDirect: true,
    });
  });

  it("gives each person in a group one conversation", () => {
    const parsed = message(wecomMessageEvent(frame({ chattype: "group", chatid: "grp1" }), new LocalAppState()));
    expect(parsed).toMatchObject({ platformChannelId: "grp1", threadKey: "alice", isDirect: false });
  });

  it("reads the text and images of a mixed message, with the key that opens each image", () => {
    const parsed = message(
      wecomMessageEvent(
        frame({
          msgtype: "mixed",
          mixed: {
            msg_item: [
              { msgtype: "text", text: { content: "look" } },
              { msgtype: "image", image: { url: "https://example.invalid/i", aeskey: "k1" } },
            ],
          },
        }),
        new LocalAppState(),
      ),
    );
    expect(parsed.text).toBe("look");
    const [file] = parsed.files;
    if (!file) throw new Error("no file");
    expect(wecomResourceOf(file)).toEqual({ url: "https://example.invalid/i", aesKey: "k1" });
  });
});

class FakeClient implements WeComClient {
  handlers: WeComClientHandlers | null = null;
  readonly calls: string[] = [];
  connect() {
    this.calls.push("connect");
  }
  disconnect() {
    this.calls.push("disconnect");
  }
  listen(handlers: WeComClientHandlers) {
    this.handlers = handlers;
  }
  async replyStream(frame: WsFrame, _streamId: string, content: string, finish?: boolean) {
    this.calls.push(`stream ${frame.headers.req_id} ${finish ? "final" : "open"} ${content}`);
    return {};
  }
  async sendMessage(chatId: string, body: { markdown: { content: string } }) {
    this.calls.push(`send ${chatId} ${body.markdown.content}`);
    return {};
  }
  async uploadMedia() {
    return { media_id: "media1" };
  }
  async sendMediaMessage(chatId: string, _type: "file", mediaId: string) {
    this.calls.push(`media ${chatId} ${mediaId}`);
    return {};
  }
  async downloadFile() {
    return { buffer: Buffer.from("x") };
  }
}

describe("wecomDriver", () => {
  it("streams the status post under the message and turns it into the answer", async () => {
    const client = new FakeClient();
    const driver = wecomDriver({ client: () => client });
    const credentials = { botId: "bot-123456", secret: "secret-1" };
    const adapter = driver.createAdapter(credentials, { rateLimited: () => {} });
    const identified = Effect.runPromise(adapter.identify());
    client.handlers?.authenticated();
    expect((await identified).workspaceId).toBe("bot-123456");

    const transport = driver.createTransport(credentials, await identified);
    const states: MessagingConnectionState[] = [];
    const messages: InboundMessage[] = [];
    transport.start({ state: (state) => states.push(state), message: (m) => messages.push(m), action: () => {} });
    client.handlers?.message(frame({}));
    expect(states).toEqual(["connected"]);
    const [inbound] = messages;
    if (!inbound) throw new Error("no message");

    const status = await Effect.runPromise(adapter.post(inbound.target, { text: "Working on it…" }));
    await Effect.runPromise(adapter.postAnswer(inbound.target, "Done.", status));
    expect(client.calls).toContain("stream req1 open Working on it…");
    expect(client.calls).toContain("stream req1 final Done.");
    expect(client.calls.some((call) => call.startsWith("send "))).toBe(false);

    // A post with no message to answer is a new message.
    await Effect.runPromise(adapter.post({ platformChannelId: "bob", replyThreadId: null }, { text: "Hi" }));
    expect(client.calls).toContain("send bob Hi");

    await Effect.runPromise(transport.stop());
    expect(client.calls).toContain("disconnect");
  });

  it("reports a refused Bot ID or Secret as an invalid token", async () => {
    const client = new FakeClient();
    const adapter = wecomDriver({ client: () => client }).createAdapter(
      { botId: "bot-123456", secret: "bad-secret" },
      { rateLimited: () => {} },
    );
    const identified = Effect.runPromise(Effect.result(adapter.identify()));
    client.handlers?.error(new WSAuthFailureError(2));
    const result = await identified;
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(String(result.failure.cause)).toContain("invalid_token");
  });
});
