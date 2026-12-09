import type { AgentProviderStatus, ProviderRuntimeStatus } from "@crewbot/contracts/ipc";
import type { Effect } from "effect";
import type { ProviderRuntimeFailure } from "./provider-runtime-effects";

/**
 * Common contract for provider CLI installers whose status and lifecycle are managed by
 * `ProviderRuntimeManager`.
 */
export interface ProviderCliInstaller {
  status(): ProviderRuntimeStatus | undefined;
  executablePath?(): string | null;
  setProvider(provider: AgentProviderStatus | undefined): void;
  install(): Effect.Effect<void, ProviderRuntimeFailure>;
  cancel(): Effect.Effect<void>;
  stop(): Effect.Effect<void>;
  on(event: "status", listener: () => void): this;
}
