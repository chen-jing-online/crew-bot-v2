import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

export type PhoneRemoteApi = CrewBotDesktopApi["phoneRemote"];

export function getDesktopPhoneRemoteApi(): PhoneRemoteApi | null {
  if (typeof window === "undefined") return null;
  return window.crewbot?.phoneRemote ?? null;
}
