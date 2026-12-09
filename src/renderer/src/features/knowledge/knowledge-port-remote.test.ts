import type { KnowledgeBase } from "@crewbot/contracts/knowledge";
import { KNOWLEDGE_ROUTES } from "@crewbot/contracts/team-protocol/knowledge-v1";
import type { TeamApiRequest } from "@crewbot/team-client/team-api-requests";
import { describe, expect, it } from "vitest";
import { createRemoteKnowledgePort } from "./knowledge-port-remote";

const SAMPLE_BASE: KnowledgeBase = {
  id: "kb_remote",
  name: "Remote Wiki",
  description: "Shared docs",
  iconName: "book-open",
  iconUrl: "",
  defaultOpen: false,
  maxDocuments: 500,
  embeddingMode: "off",
  embeddingModel: null,
  embeddingDim: null,
  chunkSize: 600,
  chunkOverlap: 80,
  docCount: 1,
  createdAt: 1_765_152_000_000,
  updatedAt: 1_765_152_000_000,
};

describe("createRemoteKnowledgePort", () => {
  it("caches remote document blobs, appends PDF #page=N, downloads, and revokes URLs on dispose", async () => {
    let blobDownloads = 0;
    let urlCounter = 0;
    const revoked: string[] = [];
    const saved: Array<{ url: string; filename: string }> = [];

    const request: TeamApiRequest = async (_method, path, decode) => {
      if (path === KNOWLEDGE_ROUTES.listBases) return decode([SAMPLE_BASE]);
      if (path === KNOWLEDGE_ROUTES.deleteDocument) return decode({ ok: true });
      throw new Error(`Unexpected path: ${path}`);
    };

    const port = createRemoteKnowledgePort({
      request: () => request,
      canManage: false,
      downloadBlob: async (docId) => {
        blobDownloads += 1;
        return {
          name: `${docId}.pdf`,
          mimeType: "application/pdf",
          base64: "JVBERg==",
        };
      },
      objectUrls: {
        createObjectURL: () => `blob:test-${++urlCounter}`,
        revokeObjectURL: (url) => {
          revoked.push(url);
        },
      },
      saveFile: (url, filename) => {
        saved.push({ url, filename });
      },
    });

    expect(port.canManage).toBe(false);
    expect(await port.listBases()).toEqual([SAMPLE_BASE]);

    // First call fetches blob; second call for another page reuses cached object URL.
    expect(await port.getDocumentBlobUrl("doc_1", 4)).toBe("blob:test-1#page=4");
    expect(await port.getDocumentBlobUrl("doc_1", 9)).toBe("blob:test-1#page=9");
    expect(await port.getDocumentBlobUrl("doc_1", null)).toBe("blob:test-1");
    expect(blobDownloads).toBe(1);

    // Bytes and download reuse the same cached blob without hitting the network again.
    const bytes = await port.fetchDocumentBytes?.("doc_1");
    expect(bytes?.byteLength).toBe(4);
    await port.downloadDocument?.("doc_1", "Handbook.pdf");
    expect(saved).toEqual([{ url: "blob:test-1", filename: "Handbook.pdf" }]);
    expect(blobDownloads).toBe(1);

    // Deleting a document invalidates its cached URL; dispose revokes any remaining URLs.
    await port.deleteDocument("doc_1");
    expect(revoked).toEqual(["blob:test-1"]);

    expect(await port.getDocumentBlobUrl("doc_2", 2)).toBe("blob:test-2#page=2");
    port.dispose();
    expect(revoked).toEqual(["blob:test-1", "blob:test-2"]);
    expect(await port.getDocumentBlobUrl("doc_3", 1)).toBeNull();
  });
});
