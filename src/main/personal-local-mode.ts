// Personal local mode in the main process: the account of this computer, and the switch that says
// whether an account service is used at all.
//
// With no `CREWBOT_AUTH_API_URL`, the app is signed in as a local account from the start and sends
// no request to an account service. A user who runs their own account service names it there: the
// school beta build does so when it is built (`SCHOOL_AUTH_API_URL`, see `school-auth-build.ts`).
// That service is used for signing in only. Push, Mobile Connect and the relays stay off in personal
// local mode either way, and the marketplace keeps reading the school catalog.

import { randomUUID } from "node:crypto";
import { rm, stat } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { AVATAR_MIME_TYPES, type AvatarMimeType, avatarFileExtension } from "@crewbot/contracts/avatar-images";
import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import type { AvatarImageInput, CentralAuthUser } from "@crewbot/contracts/ipc";
import { LOCAL_ACCOUNT_EMAIL, PERSONAL_LOCAL_MODE } from "@crewbot/contracts/personal-local-mode";
import { validateProfileName } from "@crewbot/contracts/validation";
import { createCrewBotLogger, toLogValue } from "@crewbot/logging";
import { Effect, Result, Semaphore } from "effect";
import { z } from "zod";
import { writeFileAtomically } from "../backend/atomic-json-file";
import { isMissingFileError } from "../backend/file-errors";
import { PreferenceFileFailure, readPreferenceFile, writePreferenceFile } from "./preference-file";

export const LOCAL_ACCOUNT_FILE = "local-account.json";
export const LOCAL_ACCOUNT_AVATAR_PREFIX = "local-account-avatar";

const LOCAL_AVATAR_EXTENSIONS = ["png", "jpg", "webp"] as const;
const LOCAL_AVATAR_FILE_PATTERN = /^local-account-avatar\.(?:png|jpg|webp)$/u;

const logger = createCrewBotLogger("personal-local-mode");

const StoredLocalAccount = z.object({
  version: z.literal(1),
  id: z.uuid(),
  name: z.string().exactOptional(),
  avatarFile: z.string().regex(LOCAL_AVATAR_FILE_PATTERN).exactOptional(),
  avatarMimeType: z.enum(AVATAR_MIME_TYPES).exactOptional(),
  avatarVersion: z.string().min(1).exactOptional(),
});

type StoredLocalAccountRecord = z.infer<typeof StoredLocalAccount>;

export interface ResolvedLocalAccountAvatar {
  path: string;
  mimeType: AvatarMimeType;
  version: string;
}

const localAccountWriteLocks = new Map<string, Semaphore.Semaphore>();

function writeLockFor(userDataPath: string): Semaphore.Semaphore {
  let lock = localAccountWriteLocks.get(userDataPath);
  if (!lock) {
    lock = Semaphore.makeUnsafe(1);
    localAccountWriteLocks.set(userDataPath, lock);
  }
  return lock;
}

export function localAccountAvatarUrl(avatarVersion: string): string {
  return `crewbot-avatar://user/local?v=${encodeURIComponent(avatarVersion)}`;
}

/**
 * True when this process uses no account service: the build is in personal local mode and no
 * self-hosted account service is configured.
 */
export function usesLocalAccount(env: NodeJS.ProcessEnv = process.env): boolean {
  return PERSONAL_LOCAL_MODE && !env.CREWBOT_AUTH_API_URL?.trim();
}

/**
 * Push and Mobile Connect talk only to the account service. In personal local mode they stay down
 * even with a self-hosted account service, which only signs people in.
 */
export function accountServicesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !PERSONAL_LOCAL_MODE && !usesLocalAccount(env);
}

/**
 * Signal, webhook, and GitHub relays. Outside personal local mode the account service starts them.
 * In personal local mode only a self-hosted Signal address does, which is the address the
 * content-security policy already reads.
 */
export function relaysEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!PERSONAL_LOCAL_MODE) return true;
  const signal = env.CREWBOT_REMOTE_SIGNAL_URL?.trim() || env.REMOTE_SIGNAL_URL?.trim();
  return Boolean(signal);
}

function systemUserName(): string {
  try {
    return userInfo().username.trim() || "Owner";
  } catch {
    // `userInfo` throws for a user that has no name or home in the system database.
    return "Owner";
  }
}

const resolveStoredAvatar = Effect.fn("PersonalLocalMode.resolveStoredAvatar")(function* (
  userDataPath: string,
  stored: StoredLocalAccountRecord,
) {
  if (!stored.avatarFile || !stored.avatarMimeType || !stored.avatarVersion) return null;
  const avatarPath = join(userDataPath, stored.avatarFile);
  const info = yield* Effect.result(
    Effect.tryPromise({
      try: () => stat(avatarPath),
      catch: (cause) => cause,
    }),
  );
  if (Result.isFailure(info) || !info.success.isFile()) return null;
  const resolved: ResolvedLocalAccountAvatar = {
    path: avatarPath,
    mimeType: stored.avatarMimeType,
    version: stored.avatarVersion,
  };
  return resolved;
});

const readOrCreateStoredLocalAccount = Effect.fn("PersonalLocalMode.readOrCreateStored")(function* (
  userDataPath: string,
) {
  const path = join(userDataPath, LOCAL_ACCOUNT_FILE);
  const stored = yield* Effect.result(readPreferenceFile(path, (value) => StoredLocalAccount.parse(value)));
  if (Result.isSuccess(stored)) return stored.success;
  if (!isMissingFileError(stored.failure.cause)) {
    logger.warn("The local account file is not valid. A new account id replaces it.", toLogValue(stored.failure));
  }
  const created: StoredLocalAccountRecord = { version: 1, id: randomUUID() };
  yield* writePreferenceFile(path, created, { createDirectory: true });
  return created;
});

export const resolveLocalAccountAvatar = Effect.fn("PersonalLocalMode.resolveAvatar")(function* (userDataPath: string) {
  const path = join(userDataPath, LOCAL_ACCOUNT_FILE);
  const stored = yield* Effect.result(readPreferenceFile(path, (value) => StoredLocalAccount.parse(value)));
  if (Result.isFailure(stored)) return null;
  return yield* resolveStoredAvatar(userDataPath, stored.success);
});

export const updateLocalAccountName = Effect.fn("PersonalLocalMode.updateName")(function* (
  userDataPath: string,
  name: string,
) {
  const validation = validateProfileName(name);
  if (validation.error) {
    return yield* new PreferenceFileFailure({
      cause: new Error(
        `name must contain ${INPUT_LIMITS.profileNameMin} to ${INPUT_LIMITS.profileName} safe characters.`,
      ),
    });
  }
  return yield* writeLockFor(userDataPath)
    .withPermit(
      Effect.gen(function* () {
        const path = join(userDataPath, LOCAL_ACCOUNT_FILE);
        const existing = yield* readOrCreateStoredLocalAccount(userDataPath);
        const next: StoredLocalAccountRecord = {
          ...existing,
          version: 1,
          name: validation.name,
        };
        yield* writePreferenceFile(path, next, { createDirectory: true });
        return validation.name;
      }),
    )
    .pipe(Effect.uninterruptible);
});

export const updateLocalAccountAvatar = Effect.fn("PersonalLocalMode.updateAvatar")(function* (
  userDataPath: string,
  image: AvatarImageInput | null,
) {
  return yield* writeLockFor(userDataPath)
    .withPermit(
      Effect.gen(function* () {
        const path = join(userDataPath, LOCAL_ACCOUNT_FILE);
        const existing = yield* readOrCreateStoredLocalAccount(userDataPath);
        if (image === null) {
          for (const ext of LOCAL_AVATAR_EXTENSIONS) {
            yield* Effect.tryPromise({
              try: () => rm(join(userDataPath, `${LOCAL_ACCOUNT_AVATAR_PREFIX}.${ext}`), { force: true }),
              catch: (cause) => new PreferenceFileFailure({ cause }),
            });
          }
          const next: StoredLocalAccountRecord = {
            version: 1,
            id: existing.id,
            ...(existing.name !== undefined ? { name: existing.name } : {}),
          };
          yield* writePreferenceFile(path, next, { createDirectory: true });
          return null;
        }

        const ext = avatarFileExtension(image.mimeType);
        const avatarFile = `${LOCAL_ACCOUNT_AVATAR_PREFIX}.${ext}`;
        const avatarVersion = randomUUID().replaceAll("-", "").slice(0, 16);
        yield* writeFileAtomically(join(userDataPath, avatarFile), image.bytes, { createDirectory: true }).pipe(
          Effect.mapError(({ cause }) => new PreferenceFileFailure({ cause })),
        );
        for (const otherExt of LOCAL_AVATAR_EXTENSIONS) {
          if (otherExt === ext) continue;
          yield* Effect.tryPromise({
            try: () => rm(join(userDataPath, `${LOCAL_ACCOUNT_AVATAR_PREFIX}.${otherExt}`), { force: true }),
            catch: (cause) => new PreferenceFileFailure({ cause }),
          });
        }
        const next: StoredLocalAccountRecord = {
          version: 1,
          id: existing.id,
          ...(existing.name !== undefined ? { name: existing.name } : {}),
          avatarFile,
          avatarMimeType: image.mimeType,
          avatarVersion,
        };
        yield* writePreferenceFile(path, next, { createDirectory: true });
        return localAccountAvatarUrl(avatarVersion);
      }),
    )
    .pipe(Effect.uninterruptible);
});

/**
 * The local account. Its id is made once and kept in `userData/local-account.json`: the host and
 * the team store bind data to it, so a new id would read as another account.
 */
export const loadLocalAccount = Effect.fn("PersonalLocalMode.loadAccount")(function* (userDataPath: string) {
  const stored = yield* readOrCreateStoredLocalAccount(userDataPath);
  const savedName = stored.name !== undefined ? validateProfileName(stored.name) : null;
  const resolvedAvatar = yield* resolveStoredAvatar(userDataPath, stored);
  const account: CentralAuthUser = {
    id: stored.id,
    email: LOCAL_ACCOUNT_EMAIL,
    name: savedName && !savedName.error ? savedName.name : systemUserName(),
    avatarUrl: resolvedAvatar ? localAccountAvatarUrl(resolvedAvatar.version) : null,
    chatColor: null,
  };
  return account;
});
