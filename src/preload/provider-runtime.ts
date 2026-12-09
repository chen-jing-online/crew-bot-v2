import type { ProviderRuntimeSnapshot, ProviderRuntimeStatus } from "@crewbot/contracts/ipc";
import { isDynamicRecord, isNumber, isOneOf, isString } from "@crewbot/contracts/runtime-values";

export function decodeProviderRuntimeSnapshot(value: unknown): ProviderRuntimeSnapshot {
  if (
    !isDynamicRecord(value) ||
    !isNumber(value.revision) ||
    !isDynamicRecord(value.providers) ||
    !isDynamicRecord(value.toolRuntimes)
  ) {
    throw new Error("Invalid provider runtime response.");
  }
  const providers = value.providers;
  const toolRuntimes = value.toolRuntimes;
  // One line per managed runtime, and the object literals are what enumerate them: an id added to
  // `ManagedProviderId` or `ManagedToolRuntimeId` without a line here is a compile error naming it,
  // so a new runtime can never arrive at the renderer undecoded.
  return {
    revision: value.revision,
    providers: {
      codex: decodeProviderRuntimeStatus(providers.codex),
      claude: decodeProviderRuntimeStatus(providers.claude),
      grok: decodeProviderRuntimeStatus(providers.grok),
      opencode: decodeProviderRuntimeStatus(providers.opencode),
      antigravity: decodeProviderRuntimeStatus(providers.antigravity),
      cursor: decodeProviderRuntimeStatus(providers.cursor),
      cline: decodeProviderRuntimeStatus(providers.cline),
      kimi: decodeProviderRuntimeStatus(providers.kimi),
      pi: decodeProviderRuntimeStatus(providers.pi),
      muse: decodeProviderRuntimeStatus(providers.muse),
      devin: decodeProviderRuntimeStatus(providers.devin),
      copilot: decodeProviderRuntimeStatus(providers.copilot),
      mistral: decodeProviderRuntimeStatus(providers.mistral),
      // Main sends an installer status only where it can run that provider's installer.
      ...(providers.hermes === undefined ? {} : { hermes: decodeProviderRuntimeStatus(providers.hermes) }),
      ...(providers.qwen === undefined ? {} : { qwen: decodeProviderRuntimeStatus(providers.qwen) }),
      ...(providers.codebuddy === undefined ? {} : { codebuddy: decodeProviderRuntimeStatus(providers.codebuddy) }),
      ...(providers.minimax === undefined ? {} : { minimax: decodeProviderRuntimeStatus(providers.minimax) }),
    },
    toolRuntimes: { bun: decodeProviderRuntimeStatus(toolRuntimes.bun) },
  };
}

function decodeProviderRuntimeStatus(status: unknown): ProviderRuntimeStatus {
  if (
    !isDynamicRecord(status) ||
    !isOneOf(["not-downloaded", "downloading", "finishing", "ready", "download-error"] as const, status.phase) ||
    (status.progress !== null && !isNumber(status.progress)) ||
    (status.message !== null && !isString(status.message)) ||
    (status.version !== null && !isString(status.version)) ||
    (status.availableVersion !== undefined && status.availableVersion !== null && !isString(status.availableVersion))
  ) {
    throw new Error("Invalid provider runtime response.");
  }
  return {
    phase: status.phase,
    progress: status.progress,
    message: status.message,
    version: status.version,
    availableVersion: status.availableVersion ?? null,
  };
}
