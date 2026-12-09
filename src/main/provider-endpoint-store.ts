// Encrypted main-process storage for built-in provider custom API endpoints (Claude, Codex, Hermes).
// Electron-free: the OS safeStorage cipher is injected via callbacks so tests run without Electron.

import { readFile } from "node:fs/promises";
import {
  CODEX_WIRE_APIS,
  type CodexWireApi,
  CUSTOM_ENDPOINT_PROVIDERS,
  type CustomEndpointProviderId,
  DEFAULT_CODEX_WIRE_API,
  hasControlCharacters,
  isCodexWireApi,
  isCustomEndpointProvider,
  PROVIDER_CUSTOM_ENDPOINT_LIMITS,
  type ProviderCustomEndpointSummary,
  type SetProviderCustomEndpointInput,
  sameCustomProviderOrigin,
  validateProviderCustomEndpointUrl,
} from "@crewbot/contracts/ipc";
import { sourceText } from "@crewbot/i18n/source";
import { registerSecretValue } from "@crewbot/logging";
import { Effect, Result, Schema, Semaphore } from "effect";
import { z } from "zod";
import { writeFileAtomically } from "../backend/atomic-json-file";
import type { ProviderCustomEndpointConfig } from "../backend/codex-custom-endpoint";
import { causeHelpers } from "../backend/effect-boundary";

export type { ProviderCustomEndpointConfig };

export class ProviderEndpointStoreFailure extends Schema.TaggedError<ProviderEndpointStoreFailure>()(
  "ProviderEndpointStoreFailure",
  { cause: Schema.Defect() },
) {}

const { io: endpointIO, sync: endpointSync } = causeHelpers(ProviderEndpointStoreFailure);

const MAX_ENVELOPE_BYTES = 64 * 1024;

interface StoredProviderEndpoint {
  enabled: boolean;
  baseUrl: string;
  model?: string;
  wireApi?: CodexWireApi;
  /** OS safeStorage ciphertext encoded as base64. Plaintext keys are never persisted. */
  secret?: string | null;
}

export interface ProviderEndpointCipher {
  canPersist: () => boolean;
  encrypt: (value: string) => Buffer;
  decrypt: (value: Buffer) => string;
}

const storedEntrySchema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string().min(1).max(PROVIDER_CUSTOM_ENDPOINT_LIMITS.baseUrl),
  model: z.string().min(1).max(PROVIDER_CUSTOM_ENDPOINT_LIMITS.model).optional(),
  wireApi: z.enum(CODEX_WIRE_APIS).optional(),
  secret: z.string().nullable().optional(),
});

const envelopeSchema = z.object({
  version: z.literal(1),
  endpoints: z.record(z.string(), storedEntrySchema),
});

interface Entry {
  readonly stored: StoredProviderEndpoint;
  readonly apiKey: string | null;
  readonly secretUnreadable: boolean;
}

function isErrnoCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function toSummary(provider: CustomEndpointProviderId, entry: Entry): ProviderCustomEndpointSummary {
  const summary: ProviderCustomEndpointSummary = {
    provider,
    enabled: entry.stored.enabled,
    baseUrl: entry.stored.baseUrl,
    model: entry.stored.model ?? null,
    hasApiKey: Boolean(entry.stored.secret),
  };
  if (provider === "codex") {
    summary.wireApi = entry.stored.wireApi ?? DEFAULT_CODEX_WIRE_API;
  }
  return summary;
}

function urlIssueError(issue: ReturnType<typeof validateProviderCustomEndpointUrl>): string {
  switch (issue) {
    case "credentials":
      return sourceText("error.provider.baseUrlCredentials");
    case "protocol":
      return sourceText("error.provider.baseUrlProtocol");
    default:
      return sourceText("error.provider.baseUrlInvalid");
  }
}

/**
 * Manages per-provider custom API endpoint overrides for Claude Code, Codex, and Hermes.
 *
 * - Disk file: `<userData>/provider-custom-endpoints.json` (`version: 1`), written atomically (`0o600`).
 * - Secrets: encrypted at rest with OS safeStorage, decrypted only in memory on `load()`/`set()`,
 *   and registered with `registerSecretValue` so diagnostics and logs redact them automatically.
 * - Cross-origin safety: editing with `apiKey === undefined` preserves the stored ciphertext ONLY
 *   when `sameCustomProviderOrigin(current.baseUrl, next.baseUrl)` holds; changing origin without
 *   entering a new key is rejected to prevent leaking a saved key to a new host.
 * - Forward-compatibility / corruption safety: if the file on disk is corrupt or has an unknown
 *   version, the store enters read-only mode so it neither crashes startup nor overwrites disk state.
 */
export class ProviderEndpointStore {
  readonly #path: string;
  readonly #cipher: ProviderEndpointCipher;
  #entries = new Map<CustomEndpointProviderId, Entry>();
  #loaded = false;
  #readOnly = false;
  #loadError: Error | null = null;
  #writes = Semaphore.makeUnsafe(1);

  constructor(path: string, cipher: ProviderEndpointCipher) {
    this.#path = path;
    this.#cipher = cipher;
  }

  /**
   * Loads the store from disk. Returns `null` on success (or missing file), or the load `Error`
   * when the file is unreadable / corrupt / unknown version (entering read-only protection).
   */
  load(): Effect.Effect<Error | null> {
    return Effect.gen({ self: this }, function* () {
      this.#entries = new Map();
      this.#readOnly = false;
      this.#loadError = null;
      const result = yield* Effect.result(this.#readFromDisk());
      if (Result.isSuccess(result)) {
        this.#entries = result.success;
      } else {
        this.#readOnly = true;
        const cause = result.failure.cause;
        this.#loadError = cause instanceof Error ? cause : new Error(sourceText("error.provider.endpointsReadOnly"));
      }
      this.#loaded = true;
      return this.#loadError;
    });
  }

  /** Safe summary for the renderer. Plaintext API key is never included. */
  getSummary(provider: CustomEndpointProviderId): ProviderCustomEndpointSummary | null {
    this.#requireLoaded();
    const entry = this.#entries.get(provider);
    return entry ? toSummary(provider, entry) : null;
  }

  /**
   * Main-process runtime config for spawning a provider CLI.
   * Returns `null` when no override is saved or the override is disabled.
   */
  getRuntimeConfig(provider: CustomEndpointProviderId): ProviderCustomEndpointConfig | null {
    this.#requireLoaded();
    const entry = this.#entries.get(provider);
    if (!entry?.stored.enabled) return null;
    if (entry.apiKey) registerSecretValue(entry.apiKey);
    return {
      provider,
      enabled: true,
      baseUrl: entry.stored.baseUrl,
      apiKey: entry.apiKey,
      model: entry.stored.model ?? null,
      ...(provider === "codex" ? { wireApi: entry.stored.wireApi ?? DEFAULT_CODEX_WIRE_API } : {}),
    };
  }

  /** Creates or updates a provider's custom endpoint override and persists atomically. */
  set(
    input: SetProviderCustomEndpointInput,
  ): Effect.Effect<ProviderCustomEndpointSummary, ProviderEndpointStoreFailure> {
    return this.#writes.withPermit(
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          this.#requireLoaded();
          if (this.#readOnly) {
            return yield* Effect.fail(
              new ProviderEndpointStoreFailure({ cause: new Error(sourceText("error.provider.endpointsReadOnly")) }),
            );
          }
          const validated = yield* endpointSync(() => this.#validateInput(input));
          const current = this.#entries.get(validated.provider) ?? null;

          let secret: string | null = null;
          let plaintextKey: string | null = null;

          if (validated.apiKey !== undefined) {
            if (validated.apiKey !== null) {
              if (!this.#cipher.canPersist()) {
                return yield* Effect.fail(
                  new ProviderEndpointStoreFailure({
                    cause: new Error(sourceText("error.provider.endpointNoSecureStorage")),
                  }),
                );
              }
              const keyToEncrypt = validated.apiKey;
              registerSecretValue(keyToEncrypt);
              const encrypted = yield* endpointSync(() => this.#cipher.encrypt(keyToEncrypt));
              secret = encrypted.toString("base64");
              plaintextKey = keyToEncrypt;
            }
          } else if (current?.stored.secret) {
            if (!sameCustomProviderOrigin(current.stored.baseUrl, validated.baseUrl)) {
              return yield* Effect.fail(
                new ProviderEndpointStoreFailure({
                  cause: new Error(sourceText("error.provider.endpointKeyForNewAddress")),
                }),
              );
            }
            if (current.secretUnreadable) {
              return yield* Effect.fail(
                new ProviderEndpointStoreFailure({
                  cause: new Error(sourceText("error.provider.endpointSecretUnreadable")),
                }),
              );
            }
            secret = current.stored.secret;
            plaintextKey = current.apiKey;
            if (plaintextKey) registerSecretValue(plaintextKey);
          }

          const stored: StoredProviderEndpoint = {
            enabled: validated.enabled,
            baseUrl: validated.baseUrl,
            ...(validated.model ? { model: validated.model } : {}),
            ...(validated.provider === "codex" ? { wireApi: validated.wireApi } : {}),
            secret,
          };
          const nextEntry: Entry = { stored, apiKey: plaintextKey, secretUnreadable: false };
          const nextMap = new Map(this.#entries);
          nextMap.set(validated.provider, nextEntry);
          yield* this.#persist(nextMap);
          this.#entries = nextMap;
          return toSummary(validated.provider, nextEntry);
        }),
      ),
    );
  }

  /** Completely removes the custom endpoint override and ciphertext for a provider. */
  clear(provider: CustomEndpointProviderId): Effect.Effect<void, ProviderEndpointStoreFailure> {
    return this.#writes.withPermit(
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          this.#requireLoaded();
          if (this.#readOnly) {
            return yield* Effect.fail(
              new ProviderEndpointStoreFailure({ cause: new Error(sourceText("error.provider.endpointsReadOnly")) }),
            );
          }
          if (!isCustomEndpointProvider(provider)) {
            return yield* Effect.fail(
              new ProviderEndpointStoreFailure({ cause: new Error("Unsupported custom endpoint provider.") }),
            );
          }
          if (!this.#entries.has(provider)) return;
          const nextMap = new Map(this.#entries);
          nextMap.delete(provider);
          yield* this.#persist(nextMap);
          this.#entries = nextMap;
        }),
      ),
    );
  }

  #requireLoaded(): void {
    if (!this.#loaded) throw new Error("The provider endpoint store is not loaded.");
  }

  #validateInput(input: SetProviderCustomEndpointInput): {
    provider: CustomEndpointProviderId;
    enabled: boolean;
    baseUrl: string;
    apiKey: string | null | undefined;
    model: string | null;
    wireApi: CodexWireApi;
  } {
    if (!isCustomEndpointProvider(input.provider)) {
      throw new Error("Unsupported custom endpoint provider.");
    }
    if (typeof input.enabled !== "boolean") {
      throw new Error("Invalid custom endpoint enabled flag.");
    }
    const baseUrl = input.baseUrl.trim();
    const urlIssue = validateProviderCustomEndpointUrl(baseUrl);
    if (urlIssue !== null) {
      throw new Error(urlIssueError(urlIssue));
    }
    if (hasControlCharacters(baseUrl)) {
      throw new Error(sourceText("error.provider.baseUrlInvalid"));
    }

    let model: string | null = null;
    if (input.model !== undefined && input.model !== null) {
      const trimmedModel = input.model.trim();
      if (trimmedModel.length > PROVIDER_CUSTOM_ENDPOINT_LIMITS.model || hasControlCharacters(trimmedModel)) {
        throw new Error(sourceText("error.provider.modelIdCharacter"));
      }
      model = trimmedModel.length > 0 ? trimmedModel : null;
    }

    let apiKey: string | null | undefined;
    if (input.apiKey === null) {
      apiKey = null;
    } else if (input.apiKey !== undefined) {
      const trimmedKey = input.apiKey.trim();
      if (trimmedKey.length > PROVIDER_CUSTOM_ENDPOINT_LIMITS.apiKey) {
        throw new Error(sourceText("error.provider.apiKeyTooLong"));
      }
      if (hasControlCharacters(trimmedKey)) {
        throw new Error(sourceText("error.provider.keyInvalidCharacters"));
      }
      apiKey = trimmedKey.length > 0 ? trimmedKey : undefined;
    }

    const wireApi: CodexWireApi =
      input.provider === "codex"
        ? input.wireApi === undefined
          ? DEFAULT_CODEX_WIRE_API
          : isCodexWireApi(input.wireApi)
            ? input.wireApi
            : (() => {
                throw new Error("Invalid Codex wire API protocol.");
              })()
        : DEFAULT_CODEX_WIRE_API;

    return { provider: input.provider, enabled: input.enabled, baseUrl, apiKey, model, wireApi };
  }

  #readFromDisk = Effect.fn("ProviderEndpointStore.readFromDisk")(function* (this: ProviderEndpointStore) {
    const raw = yield* endpointIO(() => readFile(this.#path, "utf8")).pipe(
      Effect.catchIf(
        (error) => isErrnoCode(error.cause, "ENOENT"),
        () => Effect.succeed<string | null>(null),
      ),
    );
    if (raw === null) return new Map<CustomEndpointProviderId, Entry>();
    if (Buffer.byteLength(raw, "utf8") > MAX_ENVELOPE_BYTES) {
      return yield* Effect.fail(
        new ProviderEndpointStoreFailure({ cause: new Error(sourceText("error.provider.credentialFileTooLarge")) }),
      );
    }
    const parsed = yield* endpointSync(() => envelopeSchema.parse(JSON.parse(raw)));
    const loaded = new Map<CustomEndpointProviderId, Entry>();
    for (const [key, stored] of Object.entries(parsed.endpoints)) {
      if (!isCustomEndpointProvider(key)) {
        return yield* Effect.fail(
          new ProviderEndpointStoreFailure({ cause: new Error(sourceText("error.provider.endpointsReadOnly")) }),
        );
      }
      if (validateProviderCustomEndpointUrl(stored.baseUrl) !== null || hasControlCharacters(stored.baseUrl)) {
        return yield* Effect.fail(
          new ProviderEndpointStoreFailure({ cause: new Error(sourceText("error.provider.endpointsReadOnly")) }),
        );
      }
      if (stored.model && hasControlCharacters(stored.model)) {
        return yield* Effect.fail(
          new ProviderEndpointStoreFailure({ cause: new Error(sourceText("error.provider.endpointsReadOnly")) }),
        );
      }
      let apiKey: string | null = null;
      let secretUnreadable = false;
      if (stored.secret) {
        const decrypted = yield* Effect.result(
          endpointSync(() => this.#cipher.decrypt(Buffer.from(stored.secret ?? "", "base64"))),
        );
        if (Result.isSuccess(decrypted) && decrypted.success.length > 0) {
          apiKey = decrypted.success;
          registerSecretValue(apiKey);
        } else {
          secretUnreadable = true;
        }
      }
      loaded.set(key, {
        stored: {
          enabled: stored.enabled,
          baseUrl: stored.baseUrl,
          ...(stored.model ? { model: stored.model } : {}),
          ...(key === "codex" ? { wireApi: stored.wireApi ?? DEFAULT_CODEX_WIRE_API } : {}),
          secret: stored.secret ?? null,
        },
        apiKey,
        secretUnreadable,
      });
    }
    return loaded;
  });

  #persist = Effect.fn("ProviderEndpointStore.persist")(function* (
    this: ProviderEndpointStore,
    entries: ReadonlyMap<CustomEndpointProviderId, Entry>,
  ) {
    const endpoints: Record<string, StoredProviderEndpoint> = {};
    for (const provider of CUSTOM_ENDPOINT_PROVIDERS) {
      const entry = entries.get(provider);
      if (entry) endpoints[provider] = entry.stored;
    }
    const payload = JSON.stringify({ version: 1 as const, endpoints }, null, 2);
    yield* writeFileAtomically(this.#path, payload, { createDirectory: true }).pipe(
      Effect.mapError((error) => new ProviderEndpointStoreFailure({ cause: error.cause })),
    );
  });
}
