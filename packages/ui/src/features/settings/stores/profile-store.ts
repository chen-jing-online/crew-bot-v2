import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import type { AvatarImageInput, CentralAuthUser } from "@crewbot/contracts/ipc";
import { isLocalAccount } from "@crewbot/contracts/personal-local-mode";
import { normalizeAccountName, validateProfileName } from "@crewbot/contracts/validation";
import { errorReference, type UserErrorDetails } from "@crewbot/user-errors";
import { createEffect, createMemo, createStore, onCleanup, untrack } from "solid-js";
import { normalizeAvatarFile } from "../../../avatar-image";
import { currentText } from "../../../text";

export interface AccountSession {
  sessionId: string;
  name: string;
  kind: "desktop" | "mobile";
  current: boolean;
  connectedAt: number;
  lastActiveAt: number;
}

interface ProfileStoreProps {
  open: boolean;
  account: CentralAuthUser;
  onUpdateAccountName: (name: string) => Promise<void>;
  onUpdateAccountAvatar: (image: AvatarImageInput | null) => Promise<void>;
  onListAccountSessions?: (() => Promise<AccountSession[]>) | undefined;
  onRevokeAccountSession?: ((sessionId: string) => Promise<void>) | undefined;
  processAvatarFile?: (file: File) => Promise<AvatarImageInput>;
}

interface ProfileNameEdit {
  busy: boolean;
  name: string;
  saveError: string | null;
  savedName: string;
  savedNotice: boolean;
  touched: boolean;
}

interface AvatarUpload {
  busy: boolean;
  error: string | null;
}

/**
 * One record per panel of the Profile tab. Each group's fields are written together — a save
 * touches the draft, its error and its busy flag at once — so they are one store rather than a
 * signal each, and replacing one field re-renders only what read that field.
 */
interface SettingsProfilePanels {
  avatar: AvatarUpload;
  profile: ProfileNameEdit;
  sessions: {
    items: AccountSession[];
    loading: boolean;
    /** The failed read or disconnect, with the code of its cause. */
    error: UserErrorDetails | null;
    revokingId: string | null;
  };
}

/**
 * The Profile tab: the display-name draft, the avatar upload and the account session list.
 *
 * Created by the settings dialog rather than by the tab, so the session list follows the dialog's
 * open state and the selected tab.
 */
const NAME_SAVED_NOTICE_MS = 2_000;

export function createSettingsProfileStore(props: ProfileStoreProps, isActive: () => boolean) {
  const [panels, setPanels] = createStore<SettingsProfilePanels>({
    avatar: { busy: false, error: null },
    profile: { busy: false, name: "", saveError: null, savedName: "", savedNotice: false, touched: false },
    sessions: { items: [], loading: false, error: null, revokingId: null },
  });
  let nameInput: HTMLInputElement | undefined;
  let sessionsRevision = 0;
  let savedNoticeTimer: ReturnType<typeof setTimeout> | undefined;

  function clearSavedNoticeTimer(): void {
    if (savedNoticeTimer === undefined) return;
    clearTimeout(savedNoticeTimer);
    savedNoticeTimer = undefined;
  }

  onCleanup(clearSavedNoticeTimer);

  const accountName = () => {
    const trimmed = props.account.name?.trim();
    if (trimmed) return trimmed;
    if (isLocalAccount(props.account)) return "";
    return props.account.email.split("@")[0] || props.account.email;
  };

  async function refreshSessions() {
    if (!props.onListAccountSessions) return;
    const revision = ++sessionsRevision;
    setPanels((state) => {
      state.sessions.loading = true;
      state.sessions.error = null;
    });
    try {
      const items = await props.onListAccountSessions();
      if (revision !== sessionsRevision) return;
      setPanels((state) => {
        state.sessions.items = items;
      });
    } catch (error) {
      if (revision !== sessionsRevision) return;
      setPanels((state) => {
        state.sessions.error = {
          message: currentText().t("settings.profile.sessions.loadFailed"),
          reference: errorReference(error),
        };
      });
    } finally {
      if (revision === sessionsRevision)
        setPanels((state) => {
          state.sessions.loading = false;
        });
    }
  }

  async function revokeSession(sessionId: string) {
    if (!props.onRevokeAccountSession || panels.sessions.revokingId) return;
    const revision = sessionsRevision;
    setPanels((state) => {
      state.sessions.revokingId = sessionId;
      state.sessions.error = null;
    });
    try {
      await props.onRevokeAccountSession(sessionId);
      if (revision !== sessionsRevision) return;
      await refreshSessions();
    } catch (error) {
      if (revision !== sessionsRevision) return;
      setPanels((state) => {
        state.sessions.error = {
          message: currentText().t("settings.profile.sessions.disconnectFailed"),
          reference: errorReference(error),
        };
      });
    } finally {
      setPanels((state) => {
        if (state.sessions.revokingId === sessionId) state.sessions.revokingId = null;
      });
    }
  }

  createEffect(
    () => ({ open: props.open, active: isActive(), accountId: props.account.id, list: props.onListAccountSessions }),
    ({ open, active, list }) => {
      sessionsRevision += 1;
      setPanels((state) => {
        state.sessions.items = [];
        state.sessions.revokingId = null;
      });
      if (open && active && list) void refreshSessions();
      return () => {
        sessionsRevision += 1;
      };
    },
  );

  createEffect(
    () => props.account.id,
    () => {
      clearSavedNoticeTimer();
      setPanels((state) => {
        state.profile.savedNotice = false;
      });
    },
  );

  createEffect(
    () => props.account.name,
    () => {
      const name = untrack(accountName);
      setPanels((state) => {
        state.profile.savedName = normalizeAccountName(name);
        state.profile.name = name;
        state.profile.touched = false;
        state.profile.saveError = null;
      });
    },
  );

  const nameValidation = createMemo(() => validateProfileName(panels.profile.name));
  const normalizedName = () => nameValidation().name;
  const nameError = () => {
    const { t } = currentText();
    switch (nameValidation().error) {
      case "unsafe":
        return t("settings.profile.name.unsafe");
      case "required":
        return t("settings.profile.name.required");
      case "too-short":
        return t("settings.profile.name.tooShort", { limit: INPUT_LIMITS.profileNameMin });
      case "too-long":
        return t("settings.profile.name.tooLong", { limit: INPUT_LIMITS.profileName });
      case null:
        return null;
    }
  };
  const immediateNameError = () => {
    const kind = nameValidation().error;
    return kind === "unsafe" || kind === "too-long";
  };
  const visibleNameError = () =>
    panels.profile.saveError ?? (panels.profile.touched || immediateNameError() ? nameError() : null);
  const nameDirty = () => normalizedName() !== panels.profile.savedName;
  const canSaveName = () => nameDirty() && nameError() === null && !panels.profile.busy;

  async function updateAvatar(image: AvatarImageInput | null): Promise<void> {
    if (panels.avatar.busy) return;
    setPanels((state) => {
      state.avatar.busy = true;
      state.avatar.error = null;
    });
    try {
      await props.onUpdateAccountAvatar(image);
    } catch (error) {
      setPanels((state) => {
        const text = currentText();
        state.avatar.error = text.errorMessage(error, text.t("settings.profile.photo.updateFailed"));
      });
    } finally {
      setPanels((state) => {
        state.avatar.busy = false;
      });
    }
  }

  function updateName(value: string): void {
    clearSavedNoticeTimer();
    setPanels((state) => {
      state.profile.name = value;
      state.profile.saveError = null;
      state.profile.savedNotice = false;
      if (!validateProfileName(value).error) state.profile.touched = false;
    });
  }

  /** The blur handler: a draft the user never changed must not start showing errors. */
  function markTouchedIfDirty(): void {
    if (!nameDirty()) return;
    setPanels((state) => {
      state.profile.touched = true;
    });
  }

  function resetName(): void {
    clearSavedNoticeTimer();
    setPanels((state) => {
      state.profile.name = state.profile.savedName;
      state.profile.touched = false;
      state.profile.saveError = null;
      state.profile.savedNotice = false;
    });
  }

  async function saveName(): Promise<void> {
    if (panels.profile.busy) return;
    setPanels((state) => {
      state.profile.touched = true;
      state.profile.saveError = null;
    });
    if (nameError()) {
      queueMicrotask(() => nameInput?.focus({ preventScroll: true }));
      return;
    }
    if (!nameDirty()) return;
    const name = normalizedName();
    clearSavedNoticeTimer();
    setPanels((state) => {
      state.profile.busy = true;
      state.profile.savedNotice = false;
    });
    try {
      await props.onUpdateAccountName(name);
      setPanels((state) => {
        state.profile.savedName = name;
        state.profile.name = name;
        state.profile.touched = false;
        state.profile.savedNotice = true;
      });
      savedNoticeTimer = setTimeout(() => {
        savedNoticeTimer = undefined;
        setPanels((state) => {
          state.profile.savedNotice = false;
        });
      }, NAME_SAVED_NOTICE_MS);
    } catch (error) {
      setPanels((state) => {
        const text = currentText();
        state.profile.saveError = text.errorMessage(error, text.t("settings.profile.name.saveFailed"));
      });
      queueMicrotask(() => nameInput?.focus({ preventScroll: true }));
    } finally {
      setPanels((state) => {
        state.profile.busy = false;
      });
    }
  }

  /** The photo as the account stores it. The edit dialog shows it before it saves it. */
  function processAvatarFile(file: File): Promise<AvatarImageInput> {
    return (props.processAvatarFile ?? normalizeAvatarFile)(file);
  }

  function clearAvatarError(): void {
    setPanels((state) => {
      state.avatar.error = null;
    });
  }

  function registerNameInput(element: HTMLInputElement): void {
    nameInput = element;
  }

  return {
    canSaveName,
    clearAvatarError,
    markTouchedIfDirty,
    nameDirty,
    processAvatarFile,
    refreshSessions,
    registerNameInput,
    resetName,
    revokeSession,
    saveName,
    state: panels,
    updateAvatar,
    updateName,
    visibleNameError,
  };
}

export type SettingsProfileStore = ReturnType<typeof createSettingsProfileStore>;
