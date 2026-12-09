import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/**
 * What the storage panels reach in main: the stored files of a server, and the agent names that
 * label them.
 */
export interface FilesPort {
  agent: Pick<CrewBotDesktopApi["agent"], "listAgents">;
  /**
   * The old provider CLI versions, the machine use and the disk are optional: a client with no store
   * of its own, such as the web client, has none.
   */
  storage: Pick<CrewBotDesktopApi["storage"], "clear" | "deleteFile" | "getUsage" | "openFile"> &
    Partial<
      Pick<
        CrewBotDesktopApi["storage"],
        | "getRemovableRuntimes"
        | "removeRemovableRuntimes"
        | "getMachineMetrics"
        | "getDisk"
        | "getLibraryFolders"
        | "changeLibraryFolders"
      >
    >;
  /** The machine alert settings, beside `storage.getMachineMetrics`. */
  hostAdmin?: Pick<CrewBotDesktopApi["hostAdmin"], "getMachineAlerts" | "setMachineAlerts">;
  /** The programs that agents left running on the server. A client without these calls hides them. */
  backgroundProcesses?: Pick<CrewBotDesktopApi["backgroundProcesses"], "list" | "stop">;
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function filesPort(): FilesPort {
  return window.crewbot;
}
