import { createSignal } from "solid-js";

const DEVELOPER_MODE_STORAGE_KEY = "crewbot:developer-mode";

let unsavedPreference: boolean | undefined;

export function readDeveloperMode(): boolean {
  if (unsavedPreference !== undefined) return unsavedPreference;
  try {
    return window.localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeDeveloperMode(enabled: boolean): void {
  try {
    window.localStorage.setItem(DEVELOPER_MODE_STORAGE_KEY, String(enabled));
    unsavedPreference = undefined;
  } catch {
    // Blocked or full storage keeps the choice for this page only.
    unsavedPreference = enabled;
  }
}

const [developerMode, setDeveloperModeSignal] = createSignal(readDeveloperMode());

function readStorageIntoSignal(event: StorageEvent): void {
  if (event.key !== null && event.key !== DEVELOPER_MODE_STORAGE_KEY) return;
  setDeveloperModeSignal(readDeveloperMode());
}

if (typeof window !== "undefined") {
  // One registration per page: addEventListener ignores the same listener twice, and HMR
  // disposal removes it when this module is replaced.
  window.addEventListener("storage", readStorageIntoSignal);
  import.meta.hot?.dispose(() => {
    window.removeEventListener("storage", readStorageIntoSignal);
  });
}

export function useDeveloperMode(): () => boolean {
  return developerMode;
}

export function setDeveloperMode(enabled: boolean): void {
  writeDeveloperMode(enabled);
  setDeveloperModeSignal(enabled);
}
