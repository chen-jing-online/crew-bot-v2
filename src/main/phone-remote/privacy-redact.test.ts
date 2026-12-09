import { describe, expect, it } from "vitest";
import {
  formatBrowserSessionAuditRecord,
  REDACTED_BYTES_VALUE,
  REDACTED_VALUE,
  redactPhoneRemoteLogData,
  redactSensitiveText,
  redactUrlToOriginPath,
} from "./privacy-redact";

describe("Phone Remote mandatory privacy redaction", () => {
  it("strips URL query strings, fragments, and credentials down to origin + pathname", () => {
    expect(
      redactUrlToOriginPath(
        "https://admin:pass@portal.example.com:8443/oauth/callback?code=secret_123&state=9#pair=tok",
      ),
    ).toBe("https://portal.example.com:8443/oauth/callback");
    expect(redactUrlToOriginPath("wss://relay.example.com/v1/phone?token=never_allow#frag")).toBe(
      "wss://relay.example.com/v1/phone",
    );
    expect(redactUrlToOriginPath("/v1/browser/view/sessions/abc/stream?frameAck=1&token=xyz#hash")).toBe(
      "/v1/browser/view/sessions/abc/stream",
    );
    expect(redactUrlToOriginPath("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA")).toBe(
      `data:${REDACTED_BYTES_VALUE}`,
    );
  });

  it("redacts all 5 sensitive classes across nested payloads, errors, headers, cookies, and frames", () => {
    const headers = new Headers({
      Authorization: "Bearer cb_super_secret_token_999",
      Cookie: "sid=plain_cookie_secret; theme=dark",
      "Content-Type": "application/json",
      Referer: "https://app.example.com/login?otp=882910#step2",
    });

    const rawFrame = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const diagnosticPayload = {
      sessionId: "sess_01",
      keyInput: {
        type: "key",
        action: "down",
        key: "p",
        code: "KeyP",
        text: "p@ssw0rd!",
      },
      pasteInput: {
        type: "paste",
        text: "my-bank-otp-654321",
      },
      cutInput: {
        cut: "cut-secret-phrase",
      },
      clipboardEvent: {
        copied: "copied-private-api-key",
        clipboard: "clipboard-contents",
      },
      screencast: {
        sequence: 12,
        image: rawFrame,
        dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD==",
      },
      rawBytes: rawFrame,
      navigationUrl: "https://bank.example.com/account/transfer?acct=9918273&token=tok_abc#confirm",
      headers,
      cdpCookies: [{ name: "session_id", value: "ultra_secret_cookie_val", domain: ".bank.example.com" }],
      storageDump: {
        localStorage: { authToken: "jwt_secret_123" },
        sessionStorage: { csrf: "csrf_secret_456" },
      },
      error: new Error(
        "Failed on https://bank.example.com/auth?secret=my_query_secret#frag with Cookie: sid=leak_me and data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
      ),
    };

    const redacted = redactPhoneRemoteLogData(diagnosticPayload);
    const serialized = JSON.stringify(redacted);

    // None of the raw secrets from any of the 5 classes may appear anywhere in the serialized log value.
    expect(serialized).not.toContain("p@ssw0rd!");
    expect(serialized).not.toContain("KeyP");
    expect(serialized).not.toContain("my-bank-otp-654321");
    expect(serialized).not.toContain("cut-secret-phrase");
    expect(serialized).not.toContain("copied-private-api-key");
    expect(serialized).not.toContain("clipboard-contents");
    expect(serialized).not.toContain("/9j/4AAQSkZJRg");
    expect(serialized).not.toContain("iVBORw0KGgo");
    expect(serialized).not.toContain("acct=9918273");
    expect(serialized).not.toContain("tok_abc");
    expect(serialized).not.toContain("#confirm");
    expect(serialized).not.toContain("otp=882910");
    expect(serialized).not.toContain("cb_super_secret_token_999");
    expect(serialized).not.toContain("plain_cookie_secret");
    expect(serialized).not.toContain("ultra_secret_cookie_val");
    expect(serialized).not.toContain("jwt_secret_123");
    expect(serialized).not.toContain("csrf_secret_456");
    expect(serialized).not.toContain("my_query_secret");
    expect(serialized).not.toContain("leak_me");

    // Safe structural metadata is preserved.
    expect(serialized).toContain("https://bank.example.com/account/transfer");
    expect(serialized).toContain("https://bank.example.com/auth");
    expect(serialized).toContain(REDACTED_VALUE);
    expect(serialized).toContain(REDACTED_BYTES_VALUE);
    expect(redactSensitiveText("Authorization: Bearer top_secret_value")).not.toContain("top_secret_value");
  });

  it("emits strictly { sessionId, deviceId, startedAt, endedAt, inputCount } in session audit logs", () => {
    const runtimeWithExtraSecrets = {
      sessionId: "sess_audit_1",
      deviceId: "dev_audit_9",
      startedAt: "2026-12-07T00:00:00.000Z",
      endedAt: "2026-12-07T00:05:00.000Z",
      inputCount: 42,
      url: "https://secret.example.com/private?token=123",
      lastTypedText: "hunter2",
    };

    const audit = formatBrowserSessionAuditRecord(runtimeWithExtraSecrets);
    expect(Object.isFrozen(audit)).toBe(true);
    expect(Object.keys(audit)).toEqual(["sessionId", "deviceId", "startedAt", "endedAt", "inputCount"]);
    expect(audit).toEqual({
      sessionId: "sess_audit_1",
      deviceId: "dev_audit_9",
      startedAt: "2026-12-07T00:00:00.000Z",
      endedAt: "2026-12-07T00:05:00.000Z",
      inputCount: 42,
    });
  });

  it("redacts remote copied clipboard payloads and IME insertText payloads with zero plaintext leak", () => {
    const copiedHostMessage = { type: "copied", text: "super-secret-token" };
    const imeInsertTextInput = { type: "insertText", text: "密码123" };
    const desktopKeyWithVk = {
      type: "key",
      action: "down",
      key: "p",
      code: "KeyP",
      text: "p",
      modifiers: 0,
      windowsVirtualKeyCode: 80,
    };

    const redactedCopied = redactPhoneRemoteLogData(copiedHostMessage);
    const redactedInsert = redactPhoneRemoteLogData(imeInsertTextInput);
    const redactedKey = redactPhoneRemoteLogData(desktopKeyWithVk);

    expect(redactedCopied).toEqual({ type: "copied", text: REDACTED_VALUE });
    expect(redactedInsert).toEqual({ type: "insertText", text: REDACTED_VALUE });
    expect(redactedKey).toEqual({
      type: "key",
      action: "down",
      key: REDACTED_VALUE,
      code: REDACTED_VALUE,
      text: REDACTED_VALUE,
      modifiers: 0,
      windowsVirtualKeyCode: REDACTED_VALUE,
    });

    const serialized = JSON.stringify({ redactedCopied, redactedInsert, redactedKey });
    expect(serialized).not.toContain("super-secret-token");
    expect(serialized).not.toContain("密码123");
    expect(serialized).not.toContain("KeyP");
    expect(serialized).not.toContain("80");
  });
});
