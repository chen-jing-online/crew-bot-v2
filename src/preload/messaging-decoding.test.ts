import { describe, expect, it } from "vitest";
import { decodeConnectorQrStateReply } from "./messaging-decoding";

describe("Connector QR onboarding replies from main", () => {
  const validQrState = {
    sessionId: "session-1",
    platform: "dingtalk",
    status: "waiting",
    qrUrl: "https://oapi.dingtalk.com/qr/confirm?code=1",
    userCode: "DING-1234",
    expiresAt: 1_700_000_000_000,
    workspaceId: null,
    error: null,
  };

  it("accepts valid idle, waiting, and connected QR states", () => {
    expect(decodeConnectorQrStateReply(validQrState)).toEqual(validQrState);
    expect(
      decodeConnectorQrStateReply({
        ...validQrState,
        status: "connected",
        qrUrl: null,
        userCode: null,
        expiresAt: null,
        workspaceId: "dingClient123456",
      }),
    ).toMatchObject({ status: "connected", workspaceId: "dingClient123456" });
  });

  it.each([
    { ...validQrState, qrUrl: "http://insecure.example.com/qr" },
    { ...validQrState, platform: "slack" },
    { ...validQrState, status: "done" },
    { ...validQrState, clientSecret: "leaked" },
    { ...validQrState, appSecret: "leaked" },
    { ...validQrState, secret: "leaked" },
    { ...validQrState, aesKey: "leaked" },
    null,
  ])("rejects malformed or secret-leaking QR state %#", (value) => {
    expect(() => decodeConnectorQrStateReply(value)).toThrow();
  });
});
