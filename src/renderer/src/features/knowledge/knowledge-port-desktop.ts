import type { KnowledgeDesktopApi } from "@crewbot/contracts/ipc";
import type { KnowledgeDocument } from "@crewbot/contracts/knowledge";
import { isMarkdownKnowledgeFilename, isTextKnowledgeFilename } from "@crewbot/ui/features/knowledge/knowledge-folder";
import type { KnowledgeLibraryFileOption, KnowledgePort } from "@crewbot/ui/features/knowledge/knowledge-port";
import { currentText } from "@crewbot/ui/text";
import { filesPort } from "../files/files-port";

function requireKnowledgeApi(): KnowledgeDesktopApi {
  const api = window.crewbot.knowledge;
  if (!api) throw new Error(currentText().t("knowledge.page.loadFailed"));
  return api;
}

export function knowledgeDocBlobUrl(docId: string, page?: number | null): string {
  const base = `crewbot-knowledge://doc/${encodeURIComponent(docId)}`;
  return page !== null && page !== undefined && page > 0 ? `${base}#page=${Math.trunc(page)}` : base;
}

function normalizeSlashes(value: string): string {
  return value.replaceAll("\\", "/").replace(/\/+$/u, "");
}

function toRelativeWorkspacePath(root: string, entryPath: string): string {
  const normRoot = normalizeSlashes(root);
  const normPath = normalizeSlashes(entryPath);
  if (normRoot && normPath.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
    return normPath.slice(normRoot.length + 1);
  }
  return normPath.replace(/^\/+/u, "");
}

function inferMimeFromFilename(filename: string) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "text/markdown";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  return "application/octet-stream";
}

export interface DesktopKnowledgePortOptions {
  canManage?: boolean | undefined;
}

/**
 * Desktop renderer `KnowledgePort` backed by Electron preload IPC (`window.crewbot.knowledge`)
 * and the main-process `crewbot-knowledge://doc/<docId>` blob stream protocol.
 */
export function createDesktopKnowledgePort(serverId: string, options?: DesktopKnowledgePortOptions): KnowledgePort {
  const maxLibraryFiles = 200;

  async function listLibraryFiles(): Promise<KnowledgeLibraryFileOption[]> {
    const files = filesPort();
    const agents = await files.agent.listAgents(serverId).catch(() => []);
    const agentNameById = new Map(agents.map((agent) => [agent.id, agent.name]));
    const items: KnowledgeLibraryFileOption[] = [];
    const seen = new Set<string>();

    const walkDirectory = async (agentId: string, agentName: string, dirPath: string, depth: number): Promise<void> => {
      if (items.length >= maxLibraryFiles || depth > 2) return;
      const listing = await window.crewbot.agent
        .listWorkspaceDirectory({ agentId, path: dirPath }, serverId)
        .catch(() => null);
      if (!listing) return;
      for (const entry of listing.entries) {
        if (items.length >= maxLibraryFiles) break;
        if (entry.kind === "file") {
          const relativePath = toRelativeWorkspacePath(listing.root, entry.path);
          const key = `${agentId}:${relativePath}`;
          if (seen.has(key)) continue;
          seen.add(key);
          items.push({
            id: key,
            agentId,
            agentName,
            name: entry.name,
            relativePath,
            size: entry.size,
            mimeType: inferMimeFromFilename(entry.name),
          });
        } else if (entry.kind === "directory" && depth < 2) {
          await walkDirectory(agentId, agentName, entry.path, depth + 1);
        }
      }
    };

    for (const agent of agents) {
      if (items.length >= maxLibraryFiles) break;
      await walkDirectory(agent.id, agent.name, ".", 0);
    }

    if (items.length === 0) {
      const usage = await files.storage.getUsage({ scope: "host" }, serverId).catch(() => null);
      for (const file of usage?.files ?? []) {
        if (items.length >= maxLibraryFiles) break;
        if (!file.agentId || file.source !== "workspace") continue;
        const key = `${file.agentId}:${file.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          id: file.id,
          agentId: file.agentId,
          agentName: agentNameById.get(file.agentId) ?? file.agentId,
          name: file.name,
          relativePath: file.name,
          size: file.size,
          mimeType: file.mimeType,
        });
      }
    }

    return items;
  }

  return {
    canManage: options?.canManage ?? true,

    listBases: () => requireKnowledgeApi().listBases(),
    createBase: (input) => requireKnowledgeApi().createBase(input),
    updateBase: (input) => requireKnowledgeApi().updateBase(input),
    deleteBase: (kbId) => requireKnowledgeApi().deleteBase(kbId),

    listDocuments: (input) => requireKnowledgeApi().listDocuments(input),
    createFolder: (input) => requireKnowledgeApi().createFolder(input),
    pickFiles: () => requireKnowledgeApi().pickFiles(),
    pickDirectory: () => requireKnowledgeApi().pickDirectory(),
    resolveDroppedPaths: (files) => requireKnowledgeApi().resolveDroppedPaths(files),
    importFiles: (input) => requireKnowledgeApi().importFiles(input),
    uploadBrowserFiles: async ({ kbId, folderPath, files, onProgress }) => {
      const api = requireKnowledgeApi();
      const resolvedPaths = api.resolveDroppedPaths(files);
      if (resolvedPaths.length === files.length && resolvedPaths.length > 0) {
        onProgress?.({
          index: 1,
          total: resolvedPaths.length,
          filename: files[0]?.name ?? "",
          percent: 50,
        });
        const imported = await api.importFiles({
          kbId,
          folderPath: folderPath ?? null,
          filePaths: resolvedPaths,
        });
        onProgress?.({
          index: resolvedPaths.length,
          total: resolvedPaths.length,
          filename: files.at(-1)?.name ?? "",
          percent: 100,
        });
        return imported;
      }

      const created: KnowledgeDocument[] = [];
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        if (!file) continue;
        onProgress?.({
          index: i + 1,
          total: files.length,
          filename: file.name,
          percent: Math.round(((i + 0.5) / files.length) * 100),
        });
        const singlePath = api.resolveDroppedPaths([file])[0];
        if (singlePath) {
          const imported = await api.importFiles({
            kbId,
            folderPath: folderPath ?? null,
            filePaths: [singlePath],
          });
          created.push(...imported);
          continue;
        }
        if (!isTextKnowledgeFilename(file.name)) {
          throw new Error(currentText().t("knowledge.docs.uploadFailed"));
        }
        const content = await file.text();
        const title = file.name.replace(/\.(md|markdown|txt)$/iu, "") || file.name;
        const doc = await api.createNote({
          kbId,
          folderPath: folderPath ?? null,
          title,
          content,
          format: isMarkdownKnowledgeFilename(file.name) ? "md" : "txt",
        });
        created.push(doc);
      }
      return created;
    },
    listLibraryFiles,
    importFromLibrary: (input) => requireKnowledgeApi().importFromLibrary(input),
    createNote: (input) => requireKnowledgeApi().createNote(input),
    updateNote: (input) => requireKnowledgeApi().updateNote(input),
    moveDocuments: (input) => requireKnowledgeApi().moveDocuments(input),
    renameDocument: (input) => requireKnowledgeApi().renameDocument(input),
    deleteDocument: (docId) => requireKnowledgeApi().deleteDocument(docId),
    rebuildDocument: (docId) => requireKnowledgeApi().rebuildDocument(docId),
    refreshDocument: (docId) => requireKnowledgeApi().refreshDocument(docId),
    getDocumentPreview: (docId) => requireKnowledgeApi().getDocumentPreview(docId),
    listDocumentChunks: (input) => requireKnowledgeApi().listDocumentChunks(input),
    getDocumentToc: (docId) => requireKnowledgeApi().getDocumentToc(docId),
    getDocumentBlobInfo: (docId) => requireKnowledgeApi().getDocumentBlobInfo(docId),
    getDocumentBlobUrl: (docId, page) => knowledgeDocBlobUrl(docId, page),
    fetchDocumentBytes: async (docId) => {
      try {
        const response = await fetch(knowledgeDocBlobUrl(docId));
        if (!response.ok) return null;
        return new Uint8Array(await response.arrayBuffer());
      } catch {
        return null;
      }
    },
    downloadDocument: async (docId, filename) => {
      const response = await fetch(knowledgeDocBlobUrl(docId));
      if (!response.ok) throw new Error(currentText().t("knowledge.preview.loadFailed"));
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    },

    searchTest: (input) => requireKnowledgeApi().searchTest(input),

    getEngineSettings: () => requireKnowledgeApi().getEngineSettings(),
    updateEngineSettings: (input) => requireKnowledgeApi().updateEngineSettings(input),
    testEmbedding: (input) => requireKnowledgeApi().testEmbedding(input),
    reindexAll: (input) => requireKnowledgeApi().reindexAll(input),
    listOnnxPresets: () => requireKnowledgeApi().listOnnxPresets(),
    getOnnxStatus: () => requireKnowledgeApi().getOnnxStatus(),
    downloadOnnxModel: (input) => requireKnowledgeApi().downloadOnnxModel(input),
    cancelOnnxDownload: (modelId) => requireKnowledgeApi().cancelOnnxDownload(modelId),
    deleteOnnxModel: (modelId) => requireKnowledgeApi().deleteOnnxModel(modelId),

    getBotKbs: (botId) => requireKnowledgeApi().getBotKbs(botId),
    setBotKbs: (input) => requireKnowledgeApi().setBotKbs(input),
    listChannelPolicies: () => requireKnowledgeApi().listChannelPolicies(),
    setChannelPolicy: (input) => requireKnowledgeApi().setChannelPolicy(input),
    getKbBindings: (kbId) => requireKnowledgeApi().getKbBindings(kbId),
    revokeKbBinding: (input) => requireKnowledgeApi().revokeKbBinding(input),
    listAuditLogs: (input) => requireKnowledgeApi().listAuditLogs(input),

    builderSend: (input) => requireKnowledgeApi().builderSend(input),
    builderCancel: (input) => requireKnowledgeApi().builderCancel(input),
    scanSource: (input) => requireKnowledgeApi().scanSource(input),
    inspectEnv: (input) => requireKnowledgeApi().inspectEnv(input ?? {}),
    applyBuildPlan: (input) => requireKnowledgeApi().applyBuildPlan(input),
    getBuildRun: (input) => requireKnowledgeApi().getBuildRun(input),
    resumeBuildRun: (input) => requireKnowledgeApi().resumeBuildRun(input),
    cancelBuildRun: (input) => requireKnowledgeApi().cancelBuildRun(input),
    undoBuildRun: (input) => requireKnowledgeApi().undoBuildRun(input),
    verifyBuild: (input) => requireKnowledgeApi().verifyBuild(input),

    onDocProgress: (listener) => {
      const api = window.crewbot.knowledge;
      return api ? api.onDocProgress(listener) : () => undefined;
    },
    onOnnxDownloadProgress: (listener) => {
      const api = window.crewbot.knowledge;
      return api ? api.onOnnxDownloadProgress(listener) : () => undefined;
    },
    onBuildProgress: (listener) => {
      const api = window.crewbot.knowledge;
      return api ? api.onBuildProgress(listener) : () => undefined;
    },
    onBuilderEvent: (listener) => {
      const api = window.crewbot.knowledge;
      return api ? api.onBuilderEvent(listener) : () => undefined;
    },
  };
}
