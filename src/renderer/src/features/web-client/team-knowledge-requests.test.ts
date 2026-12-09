import type { KnowledgeBase, KnowledgeCitation, KnowledgeDocument } from "@crewbot/contracts/knowledge";
import { KNOWLEDGE_ROUTES, knowledgeDocumentBlobPath } from "@crewbot/contracts/team-protocol/knowledge-v1";
import type { TeamProtocolV2Json } from "@crewbot/contracts/team-protocol/v2";
import type { TeamApiRequest } from "@crewbot/team-client/team-api-requests";
import {
  attachConversationKnowledgeCitations,
  attachMessageSelectedKbIds,
  downloadKnowledgeDocumentBlob,
  getBotKnowledgeBases,
  isKnowledgeBinaryBlobPath,
  isKnowledgeBinaryUploadPath,
  listChannelKnowledgePolicies,
  listKnowledgeBases,
  setBotKnowledgeBases,
  setChannelKnowledgePolicy,
  uploadKnowledgeDocument,
} from "@crewbot/team-client/team-knowledge-requests";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { decodePhoneSseEvent } from "../phone-pwa/phone-sse";

const SAMPLE_BASE: KnowledgeBase = {
  id: "kb_eng",
  name: "Engineering",
  description: "Architecture notes",
  iconName: "book-open",
  iconUrl: "",
  defaultOpen: true,
  maxDocuments: 500,
  embeddingMode: "local_onnx",
  embeddingModel: "bge-small-zh-v1.5",
  embeddingDim: 512,
  chunkSize: 600,
  chunkOverlap: 80,
  docCount: 3,
  createdAt: 1_765_152_000_000,
  updatedAt: 1_765_152_000_000,
};

const SAMPLE_DOC: KnowledgeDocument = {
  id: "doc_arch",
  kbId: "kb_eng",
  path: "specs/System Design.pdf",
  filename: "System Design.pdf",
  title: "System Design",
  isDir: false,
  origin: "user",
  userEdited: false,
  sourceKind: "upload",
  sourcePath: null,
  sourceStatus: "ok",
  blobRelPath: "cas/aa/bb",
  mimeType: "application/pdf",
  contentHash: "a1b2c3d4",
  byteSize: 4096,
  totalPages: 12,
  noTextPages: 0,
  status: "ready",
  progress: 100,
  chunkCount: 10,
  errorMessage: null,
  createdAt: 1_765_152_000_000,
  updatedAt: 1_765_152_000_000,
};

const SAMPLE_CITATION: KnowledgeCitation = {
  index: 1,
  chunkId: "chk_1",
  kbId: "kb_eng",
  kbName: "Engineering",
  docId: "doc_arch",
  docTitle: "System Design.pdf",
  pageStart: 4,
  pageEnd: 5,
  headingPath: "Overview",
  snippet: "Services communicate over typed IPC.",
};

describe("team-knowledge-requests & knowledge-v1 wire codecs", () => {
  it("preserves explicit selectedKbIds: [], omitted undefined, and non-empty lists on message send", () => {
    const baseEncoded: TeamProtocolV2Json = { body: "hello" };
    const path = "/v1/agents/agent_1/messages";

    expect(attachMessageSelectedKbIds("POST", path, baseEncoded, { body: "hello", selectedKbIds: [] }, true)).toEqual({
      body: "hello",
      selectedKbIds: [],
    });

    expect(attachMessageSelectedKbIds("POST", path, baseEncoded, { body: "hello" }, true)).toEqual({
      body: "hello",
    });

    expect(
      attachMessageSelectedKbIds("POST", path, baseEncoded, { body: "hello", selectedKbIds: ["kb_eng"] }, true),
    ).toEqual({
      body: "hello",
      selectedKbIds: ["kb_eng"],
    });

    // Disabled capability leaves the encoded request completely untouched.
    expect(
      attachMessageSelectedKbIds("POST", path, baseEncoded, { body: "hello", selectedKbIds: ["kb_eng"] }, false),
    ).toEqual({
      body: "hello",
    });

    // Non-message routes are ignored.
    expect(
      attachMessageSelectedKbIds("POST", "/v1/agents/agent_1/interrupt", baseEncoded, { selectedKbIds: [] }, true),
    ).toEqual({ body: "hello" });

    // Malformed selectedKbIds fails closed.
    expect(() =>
      attachMessageSelectedKbIds("POST", path, baseEncoded, { body: "hello", selectedKbIds: "bad" }, true),
    ).toThrow("Invalid selectedKbIds.");
  });

  it("re-attaches validated citations onto conversation responses and snapshot events", () => {
    const decodedPage: {
      messages: Array<{ id: string; body: string; optionalUndefined?: string; citations?: unknown }>;
      references: Record<string, { id: string; body: string; citations?: unknown }>;
    } = {
      messages: [{ id: "m1", body: "Answer [cite:chk_1]", optionalUndefined: undefined }],
      references: { m_ref: { id: "m_ref", body: "Quoted [cite:chk_1]" } },
    };
    const wirePage = {
      messages: [{ id: "m1", body: "Answer [cite:chk_1]", citations: [SAMPLE_CITATION] }],
      references: { m_ref: { id: "m_ref", body: "Quoted [cite:chk_1]", citations: [SAMPLE_CITATION] } },
    };

    attachConversationKnowledgeCitations(decodedPage, wirePage, true);
    expect(decodedPage.messages[0]?.citations).toEqual([SAMPLE_CITATION]);
    expect(decodedPage.references.m_ref?.citations).toEqual([SAMPLE_CITATION]);

    // Event snapshot shape `{ type, snapshot: { messages } }`
    const decodedEvent: {
      type: string;
      snapshot: { messages: Array<{ id: string; citations?: unknown }> };
    } = {
      type: "conversation-updated",
      snapshot: { messages: [{ id: "m2" }] },
    };
    const wireEvent = {
      type: "conversation-updated",
      snapshot: { messages: [{ id: "m2", citations: [SAMPLE_CITATION] }] },
    };

    attachConversationKnowledgeCitations(decodedEvent, wireEvent, true);
    expect(decodedEvent.snapshot.messages[0]?.citations).toEqual([SAMPLE_CITATION]);

    // Capability disabled does not attach citations.
    const disabledPage: { messages: Array<{ id: string; citations?: unknown }> } = { messages: [{ id: "m1" }] };
    attachConversationKnowledgeCitations(disabledPage, wirePage, false);
    expect(disabledPage.messages[0]?.citations).toBeUndefined();

    // Malformed wire citations fail closed.
    const badTarget = { messages: [{ id: "m1" }] };
    const badWire = { messages: [{ id: "m1", citations: [{ bad: true }] }] };
    expect(() => attachConversationKnowledgeCitations(badTarget, badWire, true)).toThrow(
      "Invalid conversation citations.",
    );
  });

  it("identifies binary knowledge blob and upload paths accurately", () => {
    expect(isKnowledgeBinaryBlobPath(knowledgeDocumentBlobPath("doc_arch"))).toBe(true);
    expect(isKnowledgeBinaryBlobPath("/v1/knowledge/documents/doc_arch/blob?v=1")).toBe(true);
    expect(isKnowledgeBinaryBlobPath(KNOWLEDGE_ROUTES.listDocuments)).toBe(false);

    expect(isKnowledgeBinaryUploadPath(`${KNOWLEDGE_ROUTES.uploadDocument}?kbId=kb_eng&filename=a.pdf`)).toBe(true);
    expect(isKnowledgeBinaryUploadPath(KNOWLEDGE_ROUTES.listBases)).toBe(false);
  });

  it("calls typed knowledge-v1 JSON, ACL, upload, and blob endpoints accurately", async () => {
    const calls: Array<{ method: string; path: string; body: unknown; uploadName?: string }> = [];
    const request: TeamApiRequest = async (method, path, decode, body, upload) => {
      calls.push({ method, path, body, uploadName: upload?.name });
      const pathname = new URL(path, "http://crewbot.invalid").pathname;
      if (pathname === KNOWLEDGE_ROUTES.listBases) return decode([SAMPLE_BASE]);
      if (pathname === KNOWLEDGE_ROUTES.getBotKbs || pathname === KNOWLEDGE_ROUTES.setBotKbs) {
        return decode([
          {
            botId: "agent_1",
            kbId: "kb_eng",
            permBits: 1,
            grantedBy: "owner",
            createdAt: 1_765_152_000_000,
          },
        ]);
      }
      if (pathname === KNOWLEDGE_ROUTES.listChannelPolicies) {
        return decode([
          {
            channelType: "desktop_channel",
            channelId: "ch_1",
            displayName: "Engineering",
            policyMode: "RESTRICT_ALLOWLIST",
            kbIds: ["kb_eng"],
            updatedAt: 1_765_152_000_000,
          },
        ]);
      }
      if (pathname === KNOWLEDGE_ROUTES.setChannelPolicy) {
        return decode({
          channelType: "desktop_channel",
          channelId: "ch_1",
          displayName: "Engineering",
          policyMode: "DENY_ALL",
          kbIds: [],
          updatedAt: 1_765_152_000_000,
        });
      }
      if (pathname === KNOWLEDGE_ROUTES.uploadDocument) return decode(SAMPLE_DOC);
      throw new Error(`Unexpected path: ${path}`);
    };

    const bases = await Effect.runPromise(listKnowledgeBases(request));
    expect(bases).toEqual([SAMPLE_BASE]);

    const botKbs = await Effect.runPromise(getBotKnowledgeBases(request, "agent_1"));
    expect(botKbs).toHaveLength(1);

    await Effect.runPromise(setBotKnowledgeBases(request, { botId: "agent_1", kbIds: ["kb_eng"] }));
    const policies = await Effect.runPromise(listChannelKnowledgePolicies(request));
    expect(policies[0]?.policyMode).toBe("RESTRICT_ALLOWLIST");

    const updatedPolicy = await Effect.runPromise(
      setChannelKnowledgePolicy(request, {
        channelType: "desktop_channel",
        channelId: "ch_1",
        displayName: "Engineering",
        policyMode: "DENY_ALL",
        kbIds: [],
      }),
    );
    expect(updatedPolicy.policyMode).toBe("DENY_ALL");

    const uploaded = await Effect.runPromise(
      uploadKnowledgeDocument(request, {
        kbId: "kb_eng",
        folderPath: "specs",
        upload: {
          name: "System Design.pdf",
          mimeType: "application/pdf",
          base64: "JVBERg==",
        },
      }),
    );
    expect(uploaded.id).toBe("doc_arch");
    expect(calls.at(-1)?.path).toContain("/v1/knowledge/documents/upload?");
    expect(calls.at(-1)?.uploadName).toBe("System Design.pdf");

    const downloaded = await Effect.runPromise(
      downloadKnowledgeDocumentBlob(async (path) => {
        expect(path).toBe("/v1/knowledge/documents/doc_arch/blob");
        return {
          bytes: new Uint8Array([37, 80, 68, 70]),
          mimeType: "application/pdf",
          filename: "System Design.pdf",
        };
      }, "doc_arch"),
    );
    expect(downloaded.mimeType).toBe("application/pdf");
    expect(downloaded.bytes.byteLength).toBe(4);
  });

  it("preserves knowledge citations when decoding phone SSE conversation events", () => {
    const rawEvent = {
      type: "conversation",
      snapshot: {
        botId: "agent_1",
        threadId: "thread_1",
        activeTurnId: null,
        revision: 1,
        readState: { unreadCount: 0, firstUnreadMessageId: null, lastReadMessageId: "msg_cited" },
        messages: [
          {
            id: "msg_cited",
            author: "assistant",
            text: "Policy says 5 days [cite:chk_1].",
            createdAt: "2026-12-08T00:00:00.000Z",
            status: "completed",
            citations: [SAMPLE_CITATION],
          },
        ],
      },
    };
    const decoded = decodePhoneSseEvent(rawEvent);
    expect(decoded).not.toBeNull();
    if (decoded?.type === "conversation") {
      expect(decoded.snapshot.messages[0]?.citations).toEqual([SAMPLE_CITATION]);
    }
  });
});
