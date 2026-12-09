import {
  parseCreateKnowledgeBaseInput,
  parseCreateKnowledgeFolderInput,
  parseCreateKnowledgeNoteInput,
  parseDownloadOnnxModelInput,
  parseImportKnowledgeFilesInput,
  parseImportKnowledgeFromLibraryInput,
  parseKnowledgeId,
  parseKnowledgeSearchTestInput,
  parseListAclAuditLogsInput,
  parseListKnowledgeDocumentChunksInput,
  parseListKnowledgeDocumentsInput,
  parseMoveKnowledgeDocumentsInput,
  parseOnnxModelId,
  parseReindexAllInput,
  parseRenameKnowledgeDocumentInput,
  parseRevokeKbBindingInput,
  parseSetBotKbsInput,
  parseSetChannelKbPolicyInput,
  parseTestEmbeddingInput,
  parseUpdateKnowledgeBaseInput,
  parseUpdateKnowledgeEngineSettingsInput,
  parseUpdateKnowledgeNoteInput,
} from "@crewbot/contracts/ipc";
import {
  parseApplyBuildPlanInput,
  parseKbBuilderCancelInput,
  parseKbBuilderSendInput,
  parseKbBuildRunIdInput,
  parseKbInspectEnvInput,
  parseKbScanSourceInput,
  parseKbSmokeVerifyInput,
} from "@crewbot/contracts/knowledge-builder";
import { type BrowserWindow, dialog, type OpenDialogOptions } from "electron";
import type { KnowledgeService } from "../knowledge-service";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface KnowledgeIpcDependencies {
  knowledge: KnowledgeService;
  getMainWindow: () => BrowserWindow | null;
}

const DOCUMENT_EXTENSIONS = [
  "pdf",
  "docx",
  "pptx",
  "xlsx",
  "xlsm",
  "md",
  "markdown",
  "txt",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "xml",
  "html",
  "htm",
];

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"];

export function knowledgeIpcHandlers({
  knowledge,
  getMainWindow,
}: KnowledgeIpcDependencies): Pick<IpcGroupHandlers, "knowledge"> {
  let picking = false;

  async function pickKnowledgeFiles(): Promise<string[]> {
    if (picking) return [];
    picking = true;
    const ocrEnabled = knowledge.getEngineSettings().ocrMode !== "off";
    const extensions = ocrEnabled ? [...DOCUMENT_EXTENSIONS, ...IMAGE_EXTENSIONS] : DOCUMENT_EXTENSIONS;
    const options: OpenDialogOptions = {
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Knowledge Documents", extensions },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const parent = getMainWindow();
    const result = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options)).finally(
      () => {
        picking = false;
      },
    );
    return result.canceled ? [] : result.filePaths;
  }

  async function pickKnowledgeDirectory(): Promise<string | null> {
    if (picking) return null;
    picking = true;
    const options: OpenDialogOptions = {
      properties: ["openDirectory"],
    };
    const parent = getMainWindow();
    const result = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options)).finally(
      () => {
        picking = false;
      },
    );
    return result.canceled ? null : (result.filePaths[0] ?? null);
  }

  return {
    knowledge: {
      listBases: handler(() => knowledge.listBases()),
      createBase: payloadHandler(parseCreateKnowledgeBaseInput, (input) => knowledge.createBase(input)),
      updateBase: payloadHandler(parseUpdateKnowledgeBaseInput, (input) => knowledge.updateBase(input)),
      deleteBase: payloadHandler(
        (v) => parseKnowledgeId(v, "kbId"),
        (kbId) => knowledge.deleteBase(kbId),
      ),

      listDocuments: payloadHandler(parseListKnowledgeDocumentsInput, (input) => knowledge.listDocuments(input)),
      createFolder: payloadHandler(parseCreateKnowledgeFolderInput, (input) => knowledge.createFolder(input)),
      pickFiles: handler(() => pickKnowledgeFiles()),
      pickDirectory: handler(() => pickKnowledgeDirectory()),
      importFiles: payloadHandler(parseImportKnowledgeFilesInput, (input) => knowledge.importFiles(input)),
      importFromLibrary: payloadHandler(parseImportKnowledgeFromLibraryInput, (input) =>
        knowledge.importFromLibrary(input),
      ),
      createNote: payloadHandler(parseCreateKnowledgeNoteInput, (input) => knowledge.createNote(input)),
      updateNote: payloadHandler(parseUpdateKnowledgeNoteInput, (input) => knowledge.updateNote(input)),
      moveDocuments: payloadHandler(parseMoveKnowledgeDocumentsInput, (input) => knowledge.moveDocuments(input)),
      renameDocument: payloadHandler(parseRenameKnowledgeDocumentInput, (input) => knowledge.renameDocument(input)),
      deleteDocument: payloadHandler(
        (v) => parseKnowledgeId(v, "docId"),
        (docId) => knowledge.deleteDocument(docId),
      ),
      rebuildDocument: payloadHandler(
        (v) => parseKnowledgeId(v, "docId"),
        (docId) => knowledge.rebuildDocument(docId),
      ),
      refreshDocument: payloadHandler(
        (v) => parseKnowledgeId(v, "docId"),
        (docId) => knowledge.refreshDocument(docId),
      ),
      getDocumentPreview: payloadHandler(
        (v) => parseKnowledgeId(v, "docId"),
        (docId) => knowledge.getDocumentPreview(docId),
      ),
      listDocumentChunks: payloadHandler(parseListKnowledgeDocumentChunksInput, (input) =>
        knowledge.listDocumentChunks(input),
      ),
      getDocumentToc: payloadHandler(
        (v) => parseKnowledgeId(v, "docId"),
        (docId) => knowledge.getDocumentToc(docId),
      ),
      getDocumentBlobInfo: payloadHandler(
        (v) => parseKnowledgeId(v, "docId"),
        (docId) => knowledge.getDocumentBlobInfo(docId),
      ),

      searchTest: payloadHandler(parseKnowledgeSearchTestInput, (input) => knowledge.searchTest(input)),

      getEngineSettings: handler(() => knowledge.getEngineSettings()),
      updateEngineSettings: payloadHandler(parseUpdateKnowledgeEngineSettingsInput, (input) =>
        knowledge.updateEngineSettings(input),
      ),
      testEmbedding: payloadHandler(parseTestEmbeddingInput, (input) => knowledge.testEmbedding(input)),
      reindexAll: payloadHandler(parseReindexAllInput, (input) => knowledge.reindexAll(input)),

      listOnnxPresets: handler(() => knowledge.listOnnxPresets()),
      getOnnxStatus: handler(() => knowledge.getOnnxStatus()),
      downloadOnnxModel: payloadHandler(parseDownloadOnnxModelInput, (input) => knowledge.downloadOnnxModel(input)),
      cancelOnnxDownload: payloadHandler(parseOnnxModelId, (modelId) => knowledge.cancelOnnxDownload(modelId)),
      deleteOnnxModel: payloadHandler(parseOnnxModelId, (modelId) => knowledge.deleteOnnxModel(modelId)),

      getBotKbs: payloadHandler(
        (v) => parseKnowledgeId(v, "botId"),
        (botId) => knowledge.getBotKbs(botId),
      ),
      setBotKbs: payloadHandler(parseSetBotKbsInput, (input) => knowledge.setBotKbs(input)),
      listChannelPolicies: handler(() => knowledge.listChannelPolicies()),
      setChannelPolicy: payloadHandler(parseSetChannelKbPolicyInput, (input) => knowledge.setChannelPolicy(input)),
      getKbBindings: payloadHandler(
        (v) => parseKnowledgeId(v, "kbId"),
        (kbId) => knowledge.getKbBindings(kbId),
      ),
      revokeKbBinding: payloadHandler(parseRevokeKbBindingInput, (input) => knowledge.revokeKbBinding(input)),
      listAuditLogs: payloadHandler(parseListAclAuditLogsInput, (input) => knowledge.listAuditLogs(input)),

      builderSend: payloadHandler(parseKbBuilderSendInput, (input) => knowledge.builderSend(input)),
      builderCancel: payloadHandler(parseKbBuilderCancelInput, (input) => knowledge.builderCancel(input)),
      scanSource: payloadHandler(parseKbScanSourceInput, (input) => knowledge.scanSource(input)),
      inspectEnv: payloadHandler(parseKbInspectEnvInput, (input) => knowledge.inspectEnvironment(input)),
      applyBuildPlan: payloadHandler(parseApplyBuildPlanInput, (input) => knowledge.applyBuildPlan(input)),
      getBuildRun: payloadHandler(parseKbBuildRunIdInput, (input) => knowledge.getBuildRun(input)),
      resumeBuildRun: payloadHandler(parseKbBuildRunIdInput, (input) => knowledge.resumeBuildRun(input)),
      cancelBuildRun: payloadHandler(parseKbBuildRunIdInput, (input) => knowledge.cancelBuildRun(input)),
      undoBuildRun: payloadHandler(parseKbBuildRunIdInput, (input) => knowledge.undoBuildRun(input)),
      verifyBuild: payloadHandler(parseKbSmokeVerifyInput, (input) => knowledge.verifyBuild(input)),
    },
  };
}
