import { b64u, credentialHashHex, generateDeviceToken, generateHostId } from "@crewbot/phone-e2e";
import { describe, expect, it } from "vitest";
import {
  deriveNotifyKeyFromDeviceToken,
  deriveNotifyKeyFromTokenHash,
  NotifyCryptoError,
  openNotifyPayload,
  sealNotifyPayload,
} from "./notify-crypto";

describe("notify-crypto zero-knowledge HKDF + AES-256-GCM", () => {
  it("derives identical 32-byte notifyKey on desktop (from tokenHash) and phone (from deviceToken), isolated by hostId and deviceId", async () => {
    const deviceToken = generateDeviceToken();
    const tokenHashHex = await credentialHashHex(deviceToken);
    const hostId = generateHostId();
    const hostIdB64u = b64u(hostId);

    const desktopKey = await deriveNotifyKeyFromTokenHash(tokenHashHex, hostId, "device-alpha");
    const mobileKey = await deriveNotifyKeyFromDeviceToken(deviceToken, hostIdB64u, "device-alpha");
    expect(desktopKey.byteLength).toBe(32);
    expect(mobileKey).toEqual(desktopKey);

    const otherDeviceKey = await deriveNotifyKeyFromDeviceToken(deviceToken, hostId, "device-beta");
    expect(otherDeviceKey).not.toEqual(desktopKey);

    const otherHostKey = await deriveNotifyKeyFromDeviceToken(deviceToken, generateHostId(), "device-alpha");
    expect(otherHostKey).not.toEqual(desktopKey);
  });

  it("seals inner display fields with zero plaintext leakage in outer envelope and opens cleanly on phone", async () => {
    const deviceToken = generateDeviceToken();
    const tokenHashHex = await credentialHashHex(deviceToken);
    const hostId = generateHostId();
    const deviceId = "dev-iphone-16";

    const desktopKey = await deriveNotifyKeyFromTokenHash(tokenHashHex, hostId, deviceId);
    const mobileKey = await deriveNotifyKeyFromDeviceToken(deviceToken, b64u(hostId), deviceId);

    const inner = {
      agentId: "agent-codex-7",
      agentName: "Secret Project Architect",
      title: "Approval requested",
      stepSummary: "running",
      deepLink: "#/agent/agent-codex-7",
    };

    const envelope = await sealNotifyPayload(
      desktopKey,
      {
        seq: 42,
        eventId: "evt-12345",
        kind: "approval",
        ts: 1_765_000_000_000,
        deviceId,
      },
      inner,
    );

    const serializedEnvelope = JSON.stringify(envelope);
    expect(serializedEnvelope).not.toContain(inner.agentName);
    expect(serializedEnvelope).not.toContain(inner.title);
    expect(serializedEnvelope).not.toContain("stepSummary");
    expect(serializedEnvelope).not.toContain(inner.agentId);
    expect(Object.keys(envelope).sort()).toEqual(["ciphertext", "deviceId", "eventId", "kind", "seq", "ts"]);

    const opened = await openNotifyPayload(mobileKey, envelope);
    expect(opened).toEqual(inner);
  });

  it("rejects tampered ciphertext, wrong notifyKey, and AAD metadata spoofing (seq, kind, deviceId, eventId, ts)", async () => {
    const deviceToken = generateDeviceToken();
    const hostId = generateHostId();
    const deviceId = "dev-1";
    const key = await deriveNotifyKeyFromDeviceToken(deviceToken, hostId, deviceId);
    const wrongKey = await deriveNotifyKeyFromDeviceToken(generateDeviceToken(), hostId, deviceId);

    const envelope = await sealNotifyPayload(
      key,
      {
        seq: 1,
        eventId: "evt-1",
        kind: "question",
        ts: 1_765_000_001_000,
        deviceId,
      },
      {
        agentId: "agent-1",
        agentName: "Claude",
        title: "Question waiting for your reply",
        deepLink: "#/agent/agent-1",
      },
    );

    await expect(openNotifyPayload(wrongKey, envelope)).rejects.toThrow(NotifyCryptoError);
    await expect(openNotifyPayload(key, { ...envelope, seq: 2 })).rejects.toThrow(NotifyCryptoError);
    await expect(openNotifyPayload(key, { ...envelope, kind: "test" })).rejects.toThrow(NotifyCryptoError);
    await expect(openNotifyPayload(key, { ...envelope, deviceId: "dev-2" })).rejects.toThrow(NotifyCryptoError);
    await expect(openNotifyPayload(key, { ...envelope, eventId: "evt-spoofed" })).rejects.toThrow(NotifyCryptoError);
    await expect(openNotifyPayload(key, { ...envelope, ts: envelope.ts + 1 })).rejects.toThrow(NotifyCryptoError);

    const flippedChar = envelope.ciphertext.endsWith("A") ? "B" : "A";
    const tamperedCiphertext = `${envelope.ciphertext.slice(0, -1)}${flippedChar}`;
    await expect(openNotifyPayload(key, { ...envelope, ciphertext: tamperedCiphertext })).rejects.toThrow(
      NotifyCryptoError,
    );
  });

  it("seals and opens progress and turn-ended envelopes with encrypted outcome (completed/failed/cancelled)", async () => {
    const deviceToken = generateDeviceToken();
    const hostId = generateHostId();
    const deviceId = "dev-web-1";
    const key = await deriveNotifyKeyFromDeviceToken(deviceToken, hostId, deviceId);

    const progressEnv = await sealNotifyPayload(
      key,
      {
        seq: 10,
        eventId: "evt-progress",
        kind: "progress",
        ts: 1_765_000_010_000,
        deviceId,
      },
      {
        agentId: "agent-1",
        agentName: "Builder",
        title: "Working on task",
        stepSummary: "running",
        deepLink: "#/agent/agent-1",
      },
    );
    expect(progressEnv.kind).toBe("progress");
    expect(JSON.stringify(progressEnv)).not.toContain("running");
    expect(await openNotifyPayload(key, progressEnv)).toEqual({
      agentId: "agent-1",
      agentName: "Builder",
      title: "Working on task",
      stepSummary: "running",
      deepLink: "#/agent/agent-1",
    });

    const outcomes = ["completed", "failed", "cancelled"] as const;
    for (let i = 0; i < outcomes.length; i += 1) {
      const outcome = outcomes[i];
      if (!outcome) continue;
      const endedEnv = await sealNotifyPayload(
        key,
        {
          seq: 11 + i,
          eventId: `evt-ended-${i}`,
          kind: "turn-ended",
          ts: 1_765_000_011_000 + i,
          deviceId,
        },
        {
          agentId: "agent-1",
          agentName: "Builder",
          title: `Turn ${outcome}`,
          outcome,
          deepLink: "#/agent/agent-1",
        },
      );
      expect(endedEnv.kind).toBe("turn-ended");
      expect(JSON.stringify(endedEnv)).not.toContain(outcome);
      expect(JSON.stringify(endedEnv)).not.toContain("outcome");
      expect(await openNotifyPayload(key, endedEnv)).toEqual({
        agentId: "agent-1",
        agentName: "Builder",
        title: `Turn ${outcome}`,
        outcome,
        deepLink: "#/agent/agent-1",
      });
    }
  });
});
