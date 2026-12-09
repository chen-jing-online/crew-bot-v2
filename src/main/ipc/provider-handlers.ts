import { Effect } from "effect";
// Signing in to a provider, storing the optional provider API keys, and downloading the CLI
// runtimes the providers need.

import {
  agentProviderDescriptor,
  agentProviderName,
  type DownloadableProviderId,
  isDownloadableProvider,
  isManagedRuntimeProvider,
  type ManagedProviderId,
} from "@crewbot/contracts/agent-providers";
import {
  type AgentProviderId,
  type CodexWireApi,
  type ConnectProviderAccountInput,
  type CustomEndpointProviderId,
  hasControlCharacters,
  isCodexWireApi,
  isCustomEndpointProvider,
  isProviderAccountId,
  MAX_PROVIDER_ACCOUNTS,
  PROVIDER_ACCOUNT_LABEL_MAX_LENGTH,
  PROVIDER_CUSTOM_ENDPOINT_LIMITS,
  type RemoveProviderAccountInput,
  type RenameProviderAccountInput,
  type ResetProviderUsageInput,
  type SetProviderAccountPoolInput,
  type SetProviderApiKeyInput,
  type SetProviderCustomEndpointInput,
  validateProviderCustomEndpointUrl,
} from "@crewbot/contracts/ipc";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { sourceText } from "@crewbot/i18n/source";
import { registerSecretValue } from "@crewbot/logging";
import { AgentLifecycleFailed, type AgentService } from "../../backend/agent-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { SignInRegion } from "../../backend/kimi-region";
import type { ProviderCredentialStore } from "../provider-credential-store";
import type { ProviderEndpointStore } from "../provider-endpoint-store";
import type { ProviderRuntimeManager } from "../provider-runtime-manager";
import { parseProviderId } from "./app-inputs";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { optionalPayload, requireString } from "./validation";

/** Long enough for any key a provider issues, short enough that nothing large reaches the cipher. */
const MAX_API_KEY_LENGTH = 512;

export interface ProviderIpcDependencies {
  service: AgentService;
  providerRuntimes: ProviderRuntimeManager;
  credentials: ProviderCredentialStore;
  providerEndpoints: ProviderEndpointStore;
  /** Opens a web page in the program that the user chose in Settings. */
  openLink: (url: string) => Promise<void>;
}

export function providerIpcHandlers({
  service,
  providerRuntimes,
  credentials,
  providerEndpoints,
  openLink,
}: ProviderIpcDependencies): Pick<IpcGroupHandlers, "providers" | "providerRuntimes"> {
  async function connect(provider: AgentProviderId, region: SignInRegion) {
    await runCauseEffect(providerRuntimes.ensureKeyProviderCli(provider));
    return runCauseEffect(
      service.connectProvider(
        provider,
        async (value) => {
          const url = new URL(value);
          if (url.protocol !== "https:") throw new Error(sourceText("error.provider.httpsSignInLinkOnly"));
          await openLink(url.toString());
        },
        region,
      ),
    );
  }

  return {
    providers: {
      setProviderOn: payloadHandler(parseProviderUseInput, ({ provider, on }) =>
        runCauseEffect(service.setProviderOn(provider, on)),
      ),
      connectProvider: payloadHandler(parseProviderId, (provider) => connect(provider, "global")),
      connectProviderInMainlandChina: payloadHandler(parseProviderId, (provider) => {
        if (!agentProviderDescriptor(provider).mainlandChinaSignInSite) {
          throw new Error(
            sourceText("error.provider.noMainlandChinaSignIn", { provider: agentProviderName(provider) }),
          );
        }
        return connect(provider, "mainland-cn");
      }),
      cancelProviderSignIn: payloadHandler(parseProviderId, (provider) =>
        runCauseEffect(service.cancelProviderSignIn(provider)),
      ),
      updateProviderCli: payloadHandler(parseManagedProviderId, async (provider) => {
        await runCauseEffect(providerRuntimes.downloadAndWait(provider));
        return service.getStatus();
      }),
      refreshAgentProviders: payloadHandler(optionalPayload(parseRefreshProvidersInput), (input) =>
        runCauseEffect(service.refreshProviders({ automatic: input?.automatic === true })),
      ),
      restartProvider: payloadHandler(parseProviderId, (provider) => runCauseEffect(service.restartProvider(provider))),
      cancelProviderRestart: payloadHandler(parseProviderId, async (provider) =>
        service.cancelProviderRestart(provider),
      ),
      chooseInstalledCli: payloadHandler(parseInstalledCliChoice, ({ provider, installed }) =>
        runCauseEffect(service.chooseInstalledCli(provider, installed)),
      ),
      // The code and the page it is typed on come back; nothing the code is later traded for does.
      startProviderCodeLogin: payloadHandler(parseProviderId, (provider) =>
        runCauseEffect(service.startProviderCodeLogin(provider)),
      ),
      cancelProviderCodeLogin: payloadHandler(parseProviderId, (provider) =>
        runCauseEffect(service.cancelProviderCodeLogin(provider)),
      ),
      // The key and the process that uses it change as one step, because the catalog the CLI
      // advertises is decided at spawn time: the service writes the key only when it can restart
      // the provider on it, and reports success only once the new process is up.
      setProviderApiKey: payloadHandler(parseProviderApiKeyInput, async ({ provider, key }) => {
        if (provider === "codex") return signInCodexWithApiKey(service, key);
        await runCauseEffect(providerRuntimes.ensureKeyProviderCli(provider));
        return runCauseEffect(
          service.changeProviderCredential(provider, () =>
            credentials
              .set(provider, key)
              .pipe(
                Effect.mapError(
                  (error) => new AgentLifecycleFailed({ operation: "changeProviderCredential", cause: error.cause }),
                ),
              ),
          ),
        );
      }),
      clearProviderApiKey: payloadHandler(parseProviderId, (provider) =>
        runCauseEffect(
          service.clearProviderCredential(provider, () =>
            credentials
              .clear(provider)
              .pipe(
                Effect.mapError(
                  (error) => new AgentLifecycleFailed({ operation: "changeProviderCredential", cause: error.cause }),
                ),
              ),
          ),
        ),
      ),
      // The account's sign-in opens the same way as `connectProvider`, with an https page only.
      connectProviderAccount: payloadHandler(parseConnectProviderAccountInput, ({ provider, accountId }) =>
        runCauseEffect(
          service.connectProviderAccount(provider, accountId, async (value) => {
            const url = new URL(value);
            if (url.protocol !== "https:") throw new Error(sourceText("error.provider.httpsSignInLinkOnly"));
            await openLink(url.toString());
          }),
        ),
      ),
      cancelProviderAccountSignIn: payloadHandler(parseRemoveProviderAccountInput, ({ provider, accountId }) =>
        runCauseEffect(service.cancelProviderAccountSignIn(provider, accountId)),
      ),
      renameProviderAccount: payloadHandler(parseRenameProviderAccountInput, ({ provider, accountId, label }) =>
        runCauseEffect(service.renameProviderAccount(provider, accountId, label)),
      ),
      removeProviderAccount: payloadHandler(parseRemoveProviderAccountInput, ({ provider, accountId }) =>
        runCauseEffect(service.removeProviderAccount(provider, accountId)),
      ),
      setProviderAccountPool: payloadHandler(parseSetProviderAccountPoolInput, ({ provider, enabled, leftOut }) =>
        runCauseEffect(service.setProviderAccountPool(provider, enabled, leftOut)),
      ),
      signOutProvider: payloadHandler(parseProviderId, (provider) => runCauseEffect(service.signOutProvider(provider))),
      providerUsageResets: payloadHandler(parseProviderId, (provider) =>
        runCauseEffect(service.providerUsageResets(provider)),
      ),
      resetProviderUsage: payloadHandler(parseResetProviderUsageInput, ({ provider, accountId }) =>
        runCauseEffect(service.resetProviderUsage(provider, accountId)),
      ),
      // A status, never the key: see `setProviderApiKey` in the desktop API contract.
      getProviderApiKeyState: payloadHandler(parseProviderId, async (provider) => ({
        provider,
        status: credentials.status(provider),
      })),
      // Local-only custom API endpoint overrides (Claude, Codex, Hermes). Plaintext keys never come back.
      getProviderCustomEndpoint: payloadHandler(parseCustomEndpointProviderId, async (provider) =>
        providerEndpoints.getSummary(provider),
      ),
      setProviderCustomEndpoint: payloadHandler(parseSetProviderCustomEndpointInput, async (input) => {
        const summary = await runCauseEffect(providerEndpoints.set(input));
        await runCauseEffect(service.restartProvider(input.provider)).catch(() => undefined);
        return summary;
      }),
      clearProviderCustomEndpoint: payloadHandler(parseCustomEndpointProviderId, async (provider) => {
        await runCauseEffect(providerEndpoints.clear(provider));
        await runCauseEffect(service.restartProvider(provider)).catch(() => undefined);
        return null;
      }),
    },
    providerRuntimes: {
      getStatus: handler(() => providerRuntimes.getStatus()),
      download: payloadHandler(parseDownloadableProviderId, (parsed) =>
        runCauseEffect(providerRuntimes.download(parsed)),
      ),
      cancel: payloadHandler(parseDownloadableProviderId, (parsed) => runCauseEffect(providerRuntimes.cancel(parsed))),
      measureDownload: payloadHandler(parseManagedProviderId, (parsed) =>
        runCauseEffect(providerRuntimes.measureDownload(parsed)),
      ),
      removeDownload: payloadHandler(parseManagedProviderId, (parsed) =>
        runCauseEffect(providerRuntimes.removeDownload(parsed)),
      ),
      checkForUpdates: handler(() => runCauseEffect(providerRuntimes.checkForUpdates())),
    },
  };
}

/**
 * Codex keeps its key in its own login, not in crew bot's store, so the store does not register it for
 * redaction. It is registered here, before Codex can echo it in a log line.
 */
export function signInCodexWithApiKey(service: Pick<AgentService, "signInCodexWithApiKey">, key: string) {
  registerSecretValue(key);
  return runCauseEffect(service.signInCodexWithApiKey(key));
}

/**
 * The decoder every provider key passes through before it reaches the operating system's cipher.
 *
 * Exported for the test that holds it to its limits: this is the one place a renderer-supplied
 * secret enters the main process, and each rule here decides what `safeStorage` is asked to keep.
 */
export function parseProviderApiKeyInput(value: unknown): SetProviderApiKeyInput {
  if (!isDynamicRecord(value)) throw new Error(sourceText("error.provider.keyRequired"));
  const provider = parseProviderId(value.provider);
  if (!isString(value.key) || !value.key.trim()) throw new Error(sourceText("error.provider.keyRequired"));
  if (value.key.length > MAX_API_KEY_LENGTH) throw new Error(sourceText("error.provider.keyTooLong"));
  return { provider, key: value.key.trim() };
}

function parseManagedProviderId(value: unknown): ManagedProviderId {
  const provider = parseProviderId(value);
  if (!isManagedRuntimeProvider(provider)) throw new Error("crew bot does not manage this provider's CLI.");
  return provider;
}

/** A managed runtime, or a provider that crew bot installs with the provider's own installer. */
export function parseDownloadableProviderId(value: unknown): DownloadableProviderId {
  const provider = parseProviderId(value);
  if (!isDownloadableProvider(provider)) throw new Error("crew bot does not manage this provider's CLI.");
  return provider;
}

function parseRefreshProvidersInput(value: unknown): { automatic: boolean } {
  if (!isDynamicRecord(value) || typeof value.automatic !== "boolean") throw new Error("Invalid provider refresh.");
  return { automatic: value.automatic };
}

export function parseProviderUseInput(value: unknown): { provider: AgentProviderId; on: boolean } {
  if (!isDynamicRecord(value) || typeof value.on !== "boolean") throw new Error("Invalid provider switch.");
  const provider = parseProviderId(value.provider);
  if (provider === "acp") throw new Error("Custom agents do not have a built-in provider switch.");
  return { provider, on: value.on };
}

function parseInstalledCliChoice(value: unknown): { provider: ManagedProviderId; installed: boolean } {
  if (!isDynamicRecord(value) || typeof value.installed !== "boolean") throw new Error("Invalid provider CLI choice.");
  return { provider: parseManagedProviderId(value.provider), installed: value.installed };
}

export function parseConnectProviderAccountInput(value: unknown): ConnectProviderAccountInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid provider account.");
  return {
    provider: parseProviderId(value.provider),
    accountId: value.accountId === null ? null : requireString(value.accountId, "accountId"),
  };
}

export function parseRemoveProviderAccountInput(value: unknown): RemoveProviderAccountInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid provider account.");
  return { provider: parseProviderId(value.provider), accountId: requireString(value.accountId, "accountId") };
}

/** The pool switch of a provider and the accounts that the pool leaves out. */
export function parseSetProviderAccountPoolInput(value: unknown): SetProviderAccountPoolInput {
  if (
    !isDynamicRecord(value) ||
    typeof value.enabled !== "boolean" ||
    !Array.isArray(value.leftOut) ||
    value.leftOut.length > MAX_PROVIDER_ACCOUNTS ||
    !value.leftOut.every(isProviderAccountId)
  )
    throw new Error("Invalid provider account pool.");
  return { provider: parseProviderId(value.provider), enabled: value.enabled, leftOut: value.leftOut };
}

/** The provider's own sign-in (`default`) or an account after the first. */
export function parseResetProviderUsageInput(value: unknown): ResetProviderUsageInput {
  if (!isDynamicRecord(value) || !isProviderAccountId(value.accountId)) throw new Error("Invalid provider account.");
  return { provider: parseProviderId(value.provider), accountId: value.accountId };
}

export function parseRenameProviderAccountInput(value: unknown): RenameProviderAccountInput {
  if (!isDynamicRecord(value) || (value.label !== null && !isString(value.label)))
    throw new Error("Invalid provider account.");
  const label = value.label?.trim() || null;
  if (label && label.length > PROVIDER_ACCOUNT_LABEL_MAX_LENGTH) throw new Error("Invalid provider account.");
  return { ...parseRemoveProviderAccountInput(value), label };
}

export function parseCustomEndpointProviderId(value: unknown): CustomEndpointProviderId {
  if (!isCustomEndpointProvider(value)) {
    throw new Error("Unsupported custom endpoint provider.");
  }
  return value;
}

/**
 * Validates renderer input for a local provider custom API endpoint before it reaches
 * `ProviderEndpointStore` and OS `safeStorage`.
 */
export function parseSetProviderCustomEndpointInput(value: unknown): SetProviderCustomEndpointInput {
  if (!isDynamicRecord(value) || typeof value.enabled !== "boolean" || !isString(value.baseUrl)) {
    throw new Error(sourceText("error.provider.baseUrlInvalid"));
  }
  const provider = parseCustomEndpointProviderId(value.provider);
  const baseUrl = value.baseUrl.trim();
  const urlIssue = validateProviderCustomEndpointUrl(baseUrl);
  if (urlIssue !== null || hasControlCharacters(baseUrl)) {
    if (urlIssue === "credentials") throw new Error(sourceText("error.provider.baseUrlCredentials"));
    if (urlIssue === "protocol") throw new Error(sourceText("error.provider.baseUrlProtocol"));
    throw new Error(sourceText("error.provider.baseUrlInvalid"));
  }

  let model: string | null = null;
  if (value.model !== undefined && value.model !== null) {
    if (!isString(value.model)) throw new Error(sourceText("error.provider.modelIdCharacter"));
    const trimmedModel = value.model.trim();
    if (trimmedModel.length > PROVIDER_CUSTOM_ENDPOINT_LIMITS.model || hasControlCharacters(trimmedModel)) {
      throw new Error(sourceText("error.provider.modelIdCharacter"));
    }
    model = trimmedModel.length > 0 ? trimmedModel : null;
  }

  let apiKey: string | null | undefined;
  if (value.apiKey === null) {
    apiKey = null;
  } else if (value.apiKey !== undefined) {
    if (!isString(value.apiKey)) throw new Error(sourceText("error.provider.keyInvalidCharacters"));
    const trimmedKey = value.apiKey.trim();
    if (trimmedKey.length > PROVIDER_CUSTOM_ENDPOINT_LIMITS.apiKey) {
      throw new Error(sourceText("error.provider.apiKeyTooLong"));
    }
    if (hasControlCharacters(trimmedKey)) {
      throw new Error(sourceText("error.provider.keyInvalidCharacters"));
    }
    if (trimmedKey.length > 0) {
      registerSecretValue(trimmedKey);
      apiKey = trimmedKey;
    }
  }

  let wireApi: CodexWireApi | undefined;
  if (provider === "codex" && value.wireApi !== undefined) {
    if (!isCodexWireApi(value.wireApi)) {
      throw new Error("Invalid Codex wire API protocol.");
    }
    wireApi = value.wireApi;
  }

  return {
    provider,
    enabled: value.enabled,
    baseUrl,
    ...(apiKey !== undefined ? { apiKey } : {}),
    model,
    ...(wireApi !== undefined ? { wireApi } : {}),
  };
}
