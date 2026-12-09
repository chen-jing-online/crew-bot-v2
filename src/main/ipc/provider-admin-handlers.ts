import { PROVIDERS_V5_CAPABILITY, PROVIDERS_V5_ROUTES } from "@crewbot/contracts/team-protocol/providers-v5";
import { PROVIDERS_V8_CAPABILITY, PROVIDERS_V8_ROUTES } from "@crewbot/contracts/team-protocol/providers-v8";
import { Effect } from "effect";
import type { RemoteWorkflowError } from "../remote-service-effects";
// The providers of one server's host: code sign-in, API keys, managed CLI runtimes and custom
// endpoints. On a joined server they belong to the host, so the request goes there, and the host
// answers only an owner or admin. A key only travels towards the host; no result carries one.

import type { DownloadableProviderId } from "@crewbot/contracts/agent-providers";
import {
  type AgentProviderId,
  type AgentStatus,
  decodeCustomProviderResult,
  decodeCustomProviderSummaries,
  decodeHostProviderAccountModels,
  decodeHostProviderAccountPools,
  decodeHostProviderAccountUsage,
  decodeProviderApiKeyStatus,
  decodeProviderCodeLoginStart,
  decodeProviderHostSignInStatus,
  decodeProviderRuntimeSnapshot,
  decodeProviderRuntimeSnapshotV8,
  type SubmitProviderCodeLoginInput,
  withHostProviderAccountModels,
} from "@crewbot/contracts/ipc";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@crewbot/contracts/team-api-routes";
import type { TeamCurrentCapability } from "@crewbot/contracts/team-protocol/current";
import {
  CUSTOM_PROVIDER_EDIT_CAPABILITY,
  CUSTOM_PROVIDER_EDIT_ROUTES,
} from "@crewbot/contracts/team-protocol/custom-provider-edit-v1";
import {
  CUSTOM_PROVIDER_HARNESS_CAPABILITY,
  CUSTOM_PROVIDER_HARNESS_ROUTES,
} from "@crewbot/contracts/team-protocol/custom-provider-harness-v1";
import {
  PROVIDER_ACCOUNT_MODELS_CAPABILITY,
  PROVIDER_ACCOUNT_MODELS_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-account-models-v1";
import {
  PROVIDER_ACCOUNT_POOL_CAPABILITY,
  PROVIDER_ACCOUNT_POOL_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-account-pool-v1";
import {
  PROVIDER_ACCOUNTS_CAPABILITY,
  PROVIDER_ACCOUNTS_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-accounts-v1";
import {
  PROVIDER_DEFAULT_CAPABILITY,
  PROVIDER_DEFAULT_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-default-v1";
import {
  PROVIDER_HOST_SIGN_IN_CAPABILITY,
  PROVIDER_HOST_SIGN_IN_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-host-sign-in-v1";
import {
  PROVIDER_SIGN_OUT_CAPABILITY,
  PROVIDER_SIGN_OUT_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-sign-out-v1";
import {
  PROVIDER_USAGE_RESET_CAPABILITY,
  PROVIDER_USAGE_RESET_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-usage-reset-v1";
import { PROVIDER_USE_CAPABILITY, PROVIDER_USE_ROUTES } from "@crewbot/contracts/team-protocol/provider-use-v1";
import { PROVIDERS_ADMIN_CAPABILITY, PROVIDERS_ADMIN_ROUTES } from "@crewbot/contracts/team-protocol/providers-v1";
import {
  PROVIDERS_RUNTIMES_V2_CAPABILITY,
  PROVIDERS_RUNTIMES_V2_ROUTES,
} from "@crewbot/contracts/team-protocol/providers-v2";
import {
  PROVIDERS_SIGN_IN_V3_CAPABILITY,
  PROVIDERS_SIGN_IN_V3_ROUTES,
} from "@crewbot/contracts/team-protocol/providers-v3";
import { PROVIDERS_V4_CAPABILITY, PROVIDERS_V4_ROUTES } from "@crewbot/contracts/team-protocol/providers-v4";
import { sourceText } from "@crewbot/i18n/source";
import { normalizePastedCode } from "../../backend/agent/cli-code-login";
import { AgentLifecycleFailed, type AgentService } from "../../backend/agent-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { CustomProviderChanges, PeerCustomProviderChanges } from "../custom-provider-changes";
import type { ProviderCredentialStore } from "../provider-credential-store";
import type { ProviderRuntimeManager } from "../provider-runtime-manager";
import {
  decodeAgentStatusFromHost,
  decodeHostDefaultProviderFromHost,
  decodeHostProviderAccountsFromHost,
  decodeProviderUsageResetOutcomeFromHost,
  decodeProviderUsageResetsFromHost,
  decodeProviderUseFromHost,
} from "../remote-agent-decoding";
import { acceptEmpty, type ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import { parseProviderId, parseSetup } from "./app-inputs";
import {
  parseDeleteCustomProvider,
  parseSaveCustomProvider,
  parseUpdateCustomProvider,
} from "./custom-provider-inputs";
import type { IpcGroupHandlers } from "./define-ipc-group";
import {
  parseConnectProviderAccountInput,
  parseDownloadableProviderId,
  parseProviderApiKeyInput,
  parseProviderUseInput,
  parseRemoveProviderAccountInput,
  parseRenameProviderAccountInput,
  parseResetProviderUsageInput,
  parseSetProviderAccountPoolInput,
  signInCodexWithApiKey,
} from "./provider-handlers";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

interface ProviderAdminRemoteServers {
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init?: RemoteRequestInit,
  ): Effect.Effect<T, RemoteWorkflowError>;
}

interface ProviderAdminIpcDependencies {
  service: Pick<
    AgentService,
    | "startProviderCodeLogin"
    | "submitProviderCodeLogin"
    | "cancelProviderCodeLogin"
    | "changeProviderCredential"
    | "clearProviderCredential"
    | "signInCodexWithApiKey"
  >;
  credentials: Pick<ProviderCredentialStore, "status" | "set" | "clear">;
  runtimes: Pick<
    ProviderRuntimeManager,
    "getStatus" | "download" | "cancel" | "checkForUpdates" | "ensureKeyProviderCli"
  >;
  customProviders: PeerCustomProviderChanges & Pick<CustomProviderChanges, "update">;
  remoteServers: ProviderAdminRemoteServers;
}

export function providerAdminIpcHandlers({
  service,
  credentials,
  runtimes,
  customProviders,
  remoteServers,
}: ProviderAdminIpcDependencies): Pick<IpcGroupHandlers, "providerAdmin"> {
  function remote<T>(serverId: string, path: string, body: unknown, decoder: ResponseDecoder<T>): Promise<T> {
    if (!remoteServers.supportsCapability(serverId, PROVIDERS_ADMIN_CAPABILITY))
      throw new Error(sourceText("error.provider.localOnly"));
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }

  /** A change, then the host's status, so the result is the same `AgentStatus` the local change gives. */
  async function remoteChange(serverId: string, path: string, body: unknown): Promise<AgentStatus> {
    await remote(serverId, path, body, acceptEmpty);
    return runCauseEffect(remoteServers.request(serverId, TEAM_API_ROUTES.agents.status, decodeAgentStatusFromHost));
  }

  /**
   * The runtime routes of the host: `providers-v8` names any provider, `providers-v4` includes Cursor
   * and Cline, `providers-v2` Gemini, and `providers-v1` none of them.
   */
  function keyRoutes(serverId: string) {
    if (remoteServers.supportsCapability(serverId, PROVIDERS_V8_CAPABILITY)) return PROVIDERS_V8_ROUTES;
    return remoteServers.supportsCapability(serverId, PROVIDERS_V5_CAPABILITY)
      ? PROVIDERS_V5_ROUTES
      : PROVIDERS_ADMIN_ROUTES;
  }
  function runtimeRoutes(serverId: string) {
    if (remoteServers.supportsCapability(serverId, PROVIDERS_V8_CAPABILITY)) return PROVIDERS_V8_ROUTES;
    if (remoteServers.supportsCapability(serverId, PROVIDERS_V5_CAPABILITY)) return PROVIDERS_V5_ROUTES;
    if (remoteServers.supportsCapability(serverId, PROVIDERS_V4_CAPABILITY)) return PROVIDERS_V4_ROUTES;
    return remoteServers.supportsCapability(serverId, PROVIDERS_RUNTIMES_V2_CAPABILITY)
      ? PROVIDERS_RUNTIMES_V2_ROUTES
      : PROVIDERS_ADMIN_ROUTES;
  }

  /**
   * The sign-in routes of the host: `providers-v8` names any provider, `providers-v4` signs in Codex, Claude, Grok, Cursor and Cline,
   * and `providers-v3` Codex, Claude and Grok. An older host has `providers-v1` only, which signs in
   * Codex, so another provider is refused here and not by the host.
   */
  function signInRoutes(serverId: string, provider: AgentProviderId) {
    if (remoteServers.supportsCapability(serverId, PROVIDERS_V8_CAPABILITY)) return PROVIDERS_V8_ROUTES;
    if (remoteServers.supportsCapability(serverId, PROVIDERS_V4_CAPABILITY)) return PROVIDERS_V4_ROUTES;
    if (remoteServers.supportsCapability(serverId, PROVIDERS_SIGN_IN_V3_CAPABILITY)) return PROVIDERS_SIGN_IN_V3_ROUTES;
    if (provider !== "codex") throw new Error(sourceText("error.provider.localOnly"));
    return PROVIDERS_ADMIN_ROUTES;
  }

  /**
   * A sign-in in the browser of a joined server's host, which only a host with
   * `provider-host-sign-in-v1` runs. This computer signs in with its own browser, through Connect.
   */
  const hostSignIn = <T>(run: (provider: AgentProviderId, serverId: string) => Promise<T>) =>
    scopedHandler(parseProviderId, {
      local: () => Promise.reject(new Error(sourceText("error.team.providersUnsupported"))),
      remote: (provider: AgentProviderId, serverId: string) => {
        if (!remoteServers.supportsCapability(serverId, PROVIDER_HOST_SIGN_IN_CAPABILITY))
          throw new Error(sourceText("error.team.providersUnsupported"));
        return run(provider, serverId);
      },
    });

  /** The accounts of a joined server's host's providers, which only a host with `provider-accounts-v1` holds. */
  function requireAccounts(serverId: string): void {
    if (!remoteServers.supportsCapability(serverId, PROVIDER_ACCOUNTS_CAPABILITY))
      throw new Error(sourceText("error.team.providersUnsupported"));
  }
  const accountsQuery = <T>(path: string, decoder: ResponseDecoder<T>) =>
    scopedQueryHandler({
      local: () => Promise.reject(new Error(sourceText("error.team.providersUnsupported"))),
      remote: (serverId) => {
        requireAccounts(serverId);
        return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body: {} }));
      },
    });
  const accountsRequest = <I, T>(
    parse: (value: unknown) => I,
    path: string,
    decoder: ResponseDecoder<T>,
    body: (input: I) => unknown = (input) => input,
  ) =>
    scopedHandler(parse, {
      local: () => Promise.reject(new Error(sourceText("error.team.providersUnsupported"))),
      remote: (input: I, serverId: string) => {
        requireAccounts(serverId);
        return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body: body(input) }));
      },
    });

  /**
   * The provider that a new agent of a joined server's host starts on, which only a host with
   * `provider-default-v1` serves. This computer's own is `app.saveSetup`.
   */
  function hostDefaultProvider(serverId: string, path: string, body: unknown) {
    if (!remoteServers.supportsCapability(serverId, PROVIDER_DEFAULT_CAPABILITY))
      throw new Error(sourceText("error.team.providerDefaultUnsupported"));
    return runCauseEffect(
      remoteServers.request(serverId, path, decodeHostDefaultProviderFromHost, { method: "POST", body }),
    );
  }

  /**
   * The on/off switch of a joined server's host's built-in providers, which only a host with
   * `provider-use-v1` serves. This computer's own switch is `providers.setProviderOn`.
   */
  function providerUse(serverId: string, path: string, body: unknown) {
    if (!remoteServers.supportsCapability(serverId, PROVIDER_USE_CAPABILITY))
      throw new Error(sourceText("error.team.providerUseUnsupported"));
    return runCauseEffect(remoteServers.request(serverId, path, decodeProviderUseFromHost, { method: "POST", body }));
  }

  /**
   * The usage reset credits of a joined server's host's accounts, which only a host with
   * `provider-usage-reset-v1` spends. This computer's own go through `providers`.
   */
  const usageResetRequest = <I, T>(
    parse: (value: unknown) => I,
    path: string,
    decoder: ResponseDecoder<T>,
    body: (input: I) => unknown = (input) => input,
  ) =>
    scopedHandler(parse, {
      local: () => Promise.reject(new Error(sourceText("error.team.providersUnsupported"))),
      remote: (input: I, serverId: string) => {
        if (!remoteServers.supportsCapability(serverId, PROVIDER_USAGE_RESET_CAPABILITY))
          throw new Error(sourceText("error.team.providersUnsupported"));
        return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body: body(input) }));
      },
    });

  /**
   * `custom-provider-edit-v1` also names the header names of each endpoint, so an edit keeps them;
   * `custom-provider-harness-v1` names the harness of each endpoint; `providers-v1` does neither.
   */
  function customRoutes(serverId: string) {
    if (remoteServers.supportsCapability(serverId, CUSTOM_PROVIDER_EDIT_CAPABILITY)) return CUSTOM_PROVIDER_EDIT_ROUTES;
    return remoteServers.supportsCapability(serverId, CUSTOM_PROVIDER_HARNESS_CAPABILITY)
      ? CUSTOM_PROVIDER_HARNESS_ROUTES
      : PROVIDERS_ADMIN_ROUTES;
  }

  /** `providers-v8` lists the runtimes as rows; the older route sets give the IPC record. */
  function runtimeDecoder(serverId: string) {
    return remoteServers.supportsCapability(serverId, PROVIDERS_V8_CAPABILITY)
      ? decodeProviderRuntimeSnapshotV8
      : decodeProviderRuntimeSnapshot;
  }
  const runtime =
    (route: "runtimesDownload" | "runtimesCancel") => (provider: DownloadableProviderId, serverId: string) =>
      remote(serverId, runtimeRoutes(serverId)[route], { provider }, runtimeDecoder(serverId));

  return {
    providerAdmin: {
      startCodeLogin: scopedHandler(parseProviderId, {
        local: (provider) => runCauseEffect(service.startProviderCodeLogin(provider)),
        remote: (provider, serverId) =>
          remote(serverId, signInRoutes(serverId, provider).codeLoginStart, { provider }, decodeProviderCodeLoginStart),
      }),
      submitCodeLogin: scopedHandler(parseSubmitCodeLoginInput, {
        local: ({ provider, code }) => service.submitProviderCodeLogin(provider, code),
        remote: (input, serverId) => {
          if (remoteServers.supportsCapability(serverId, PROVIDERS_V8_CAPABILITY))
            return remoteChange(serverId, PROVIDERS_V8_ROUTES.codeLoginSubmit, input);
          if (remoteServers.supportsCapability(serverId, PROVIDERS_V4_CAPABILITY))
            return remoteChange(serverId, PROVIDERS_V4_ROUTES.codeLoginSubmit, input);
          if (!remoteServers.supportsCapability(serverId, PROVIDERS_SIGN_IN_V3_CAPABILITY))
            throw new Error(sourceText("error.provider.localOnly"));
          return remoteChange(serverId, PROVIDERS_SIGN_IN_V3_ROUTES.codeLoginSubmit, input);
        },
      }),
      cancelCodeLogin: scopedHandler(parseProviderId, {
        local: (provider) => runCauseEffect(service.cancelProviderCodeLogin(provider)),
        remote: (provider, serverId) =>
          remoteChange(serverId, signInRoutes(serverId, provider).codeLoginCancel, { provider }),
      }),
      startHostSignIn: hostSignIn(async (provider, serverId) => {
        await remote(serverId, PROVIDER_HOST_SIGN_IN_ROUTES.start, { provider }, acceptEmpty);
      }),
      hostSignInStatus: hostSignIn((provider, serverId) =>
        remote(serverId, PROVIDER_HOST_SIGN_IN_ROUTES.status, { provider }, decodeProviderHostSignInStatus),
      ),
      cancelHostSignIn: hostSignIn((provider, serverId) =>
        remoteChange(serverId, PROVIDER_HOST_SIGN_IN_ROUTES.cancel, { provider }),
      ),
      // A host with `provider-account-models-v1` also gives the models of each account after the
      // first. When that read fails, the accounts come without them, as from an older host.
      accounts: scopedQueryHandler({
        local: () => Promise.reject(new Error(sourceText("error.team.providersUnsupported"))),
        remote: (serverId) => {
          requireAccounts(serverId);
          const list = remoteServers.request(
            serverId,
            PROVIDER_ACCOUNTS_ROUTES.list,
            decodeHostProviderAccountsFromHost,
            {
              method: "POST",
              body: {},
            },
          );
          const models = remoteServers.supportsCapability(serverId, PROVIDER_ACCOUNT_MODELS_CAPABILITY)
            ? remoteServers
                .request(serverId, PROVIDER_ACCOUNT_MODELS_ROUTES.list, decodeHostProviderAccountModels, {
                  method: "POST",
                  body: {},
                })
                .pipe(Effect.orElseSucceed(() => null))
            : Effect.succeed(null);
          // A host with `provider-account-pool-v1` also gives its pools. When that read fails, the
          // accounts come without them, as from an older host.
          const pools = remoteServers.supportsCapability(serverId, PROVIDER_ACCOUNT_POOL_CAPABILITY)
            ? remoteServers
                .request(serverId, PROVIDER_ACCOUNT_POOL_ROUTES.list, decodeHostProviderAccountPools, {
                  method: "POST",
                  body: {},
                })
                .pipe(Effect.orElseSucceed(() => null))
            : Effect.succeed(null);
          return runCauseEffect(
            Effect.all([list, models, pools], { concurrency: "unbounded" }).pipe(
              Effect.map(([accounts, extra, pooled]) => {
                const withModels = extra ? withHostProviderAccountModels(accounts, extra) : accounts;
                return pooled ? { ...withModels, pools: pooled } : withModels;
              }),
            ),
          );
        },
      }),
      accountUsage: accountsQuery(PROVIDER_ACCOUNTS_ROUTES.usage, decodeHostProviderAccountUsage),
      startAccountSignIn: accountsRequest(
        parseConnectProviderAccountInput,
        PROVIDER_ACCOUNTS_ROUTES.signInStart,
        acceptEmpty,
      ),
      accountSignInStatus: accountsRequest(
        parseProviderId,
        PROVIDER_ACCOUNTS_ROUTES.signInStatus,
        decodeProviderHostSignInStatus,
        (provider) => ({ provider }),
      ),
      cancelAccountSignIn: accountsRequest(
        parseProviderId,
        PROVIDER_ACCOUNTS_ROUTES.signInCancel,
        acceptEmpty,
        (provider) => ({ provider }),
      ),
      renameAccount: accountsRequest(parseRenameProviderAccountInput, PROVIDER_ACCOUNTS_ROUTES.rename, acceptEmpty),
      removeAccount: accountsRequest(parseRemoveProviderAccountInput, PROVIDER_ACCOUNTS_ROUTES.remove, acceptEmpty),
      setAccountPool: scopedHandler(parseSetProviderAccountPoolInput, {
        local: () => Promise.reject(new Error(sourceText("error.team.providersUnsupported"))),
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, PROVIDER_ACCOUNT_POOL_CAPABILITY))
            throw new Error(sourceText("error.team.providersUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, PROVIDER_ACCOUNT_POOL_ROUTES.update, acceptEmpty, {
              method: "POST",
              body: input,
            }),
          );
        },
      }),
      hostDefaultProvider: scopedQueryHandler({
        local: () => Promise.reject(new Error(sourceText("error.team.providerDefaultUnsupported"))),
        remote: (serverId) => hostDefaultProvider(serverId, PROVIDER_DEFAULT_ROUTES.settings, {}),
      }),
      setHostDefaultProvider: scopedHandler(parseSetup, {
        local: () => Promise.reject(new Error(sourceText("error.team.providerDefaultUnsupported"))),
        remote: (input, serverId) =>
          hostDefaultProvider(serverId, PROVIDER_DEFAULT_ROUTES.update, {
            provider: input.preferredProvider,
            model: input.preferredModel,
          }),
      }),
      providerUse: scopedQueryHandler({
        local: () => Promise.reject(new Error(sourceText("error.team.providerUseUnsupported"))),
        remote: (serverId) => providerUse(serverId, PROVIDER_USE_ROUTES.list, {}),
      }),
      setProviderUse: scopedHandler(parseProviderUseInput, {
        local: () => Promise.reject(new Error(sourceText("error.team.providerUseUnsupported"))),
        remote: (input, serverId) => providerUse(serverId, PROVIDER_USE_ROUTES.set, input),
      }),
      usageResets: usageResetRequest(
        parseProviderId,
        PROVIDER_USAGE_RESET_ROUTES.list,
        decodeProviderUsageResetsFromHost,
        (provider) => ({ provider }),
      ),
      resetUsage: usageResetRequest(
        parseResetProviderUsageInput,
        PROVIDER_USAGE_RESET_ROUTES.consume,
        decodeProviderUsageResetOutcomeFromHost,
      ),
      // This computer's own sign-in goes through `providers`.
      signOut: scopedHandler(parseProviderId, {
        local: () => Promise.reject(new Error(sourceText("error.team.providersUnsupported"))),
        remote: (provider, serverId) => {
          if (!remoteServers.supportsCapability(serverId, PROVIDER_SIGN_OUT_CAPABILITY))
            throw new Error(sourceText("error.team.providersUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, PROVIDER_SIGN_OUT_ROUTES.signOut, acceptEmpty, {
              method: "POST",
              body: { provider },
            }),
          );
        },
      }),
      getApiKeyState: scopedHandler(parseProviderId, {
        local: (provider) => ({ provider, status: credentials.status(provider) }),
        remote: async (provider, serverId) => ({
          provider,
          status: await remote(serverId, keyRoutes(serverId).apiKeyState, { provider }, decodeProviderApiKeyStatus),
        }),
      }),
      setApiKey: scopedHandler(parseProviderApiKeyInput, {
        local: async ({ provider, key }) => {
          if (provider === "codex") return signInCodexWithApiKey(service, key);
          await runCauseEffect(runtimes.ensureKeyProviderCli(provider));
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
        },
        remote: (input, serverId) => remoteChange(serverId, keyRoutes(serverId).apiKeySet, input),
      }),
      clearApiKey: scopedHandler(parseProviderId, {
        local: (provider) =>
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
        remote: (provider, serverId) => remoteChange(serverId, keyRoutes(serverId).apiKeyClear, { provider }),
      }),
      getRuntimes: scopedQueryHandler({
        local: () => runtimes.getStatus(),
        remote: (serverId) => remote(serverId, runtimeRoutes(serverId).runtimesStatus, {}, runtimeDecoder(serverId)),
      }),
      downloadRuntime: scopedHandler(parseDownloadableProviderId, {
        local: (provider) => runCauseEffect(runtimes.download(provider)),
        remote: runtime("runtimesDownload"),
      }),
      cancelRuntime: scopedHandler(parseDownloadableProviderId, {
        local: (provider) => runCauseEffect(runtimes.cancel(provider)),
        remote: runtime("runtimesCancel"),
      }),
      checkRuntimeUpdates: scopedQueryHandler({
        local: () => runCauseEffect(runtimes.checkForUpdates()),
        remote: (serverId) => remote(serverId, runtimeRoutes(serverId).runtimesCheck, {}, runtimeDecoder(serverId)),
      }),
      listCustomProviders: scopedQueryHandler({
        local: () => customProviders.list(),
        remote: (serverId) => remote(serverId, customRoutes(serverId).customList, {}, decodeCustomProviderSummaries),
      }),
      saveCustomProvider: scopedHandler(parseSaveCustomProvider, {
        local: (input) => runCauseEffect(customProviders.save(input)),
        remote: (input, serverId) =>
          remote(serverId, customRoutes(serverId).customSave, input, decodeCustomProviderResult),
      }),
      updateCustomProvider: scopedHandler(parseUpdateCustomProvider, {
        local: (input) => runCauseEffect(customProviders.update(input)),
        remote: (input, serverId) => {
          // A host without `custom-provider-edit-v1` has no edit route.
          if (!remoteServers.supportsCapability(serverId, CUSTOM_PROVIDER_EDIT_CAPABILITY))
            throw new Error(sourceText("error.provider.localOnly"));
          // The host keeps the harness and the model settings; the wire has neither.
          return remote(
            serverId,
            CUSTOM_PROVIDER_EDIT_ROUTES.customUpdate,
            {
              id: input.id,
              name: input.name,
              baseUrl: input.baseUrl,
              models: input.models.map(({ id, name }) => ({ id, name })),
              ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
              ...(input.headers !== undefined ? { headers: input.headers } : {}),
            },
            decodeCustomProviderResult,
          );
        },
      }),
      deleteCustomProvider: scopedHandler(parseDeleteCustomProvider, {
        local: ({ id }) => runCauseEffect(customProviders.remove(id)),
        remote: (input, serverId) =>
          remote(serverId, customRoutes(serverId).customDelete, input, decodeCustomProviderResult),
      }),
    },
  };
}

/** The error never quotes the code, which is a credential. */
function parseSubmitCodeLoginInput(value: unknown): SubmitProviderCodeLoginInput {
  if (!isDynamicRecord(value) || !isString(value.code)) throw new Error(sourceText("error.provider.codeLoginBadCode"));
  return { provider: parseProviderId(value.provider), code: normalizePastedCode(value.code) };
}
