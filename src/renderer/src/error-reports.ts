import type { AppInfo, CentralAuthUser } from "@crewbot/contracts/ipc";
import type { FailureProperties } from "@crewbot/telemetry";

export const ANALYTICS_SCHEMA_VERSION = 1;
export const WEB_PREFERENCE = "crewbot:web:error-reports-enabled";

export interface WebAccountPending {
  enabled: boolean;
  at: number;
}

export function configureDesktopReports(
  _info: AppInfo,
  _tracking: boolean,
  _user: Pick<CentralAuthUser, "id" | "email"> | null,
  _options?: { endpoint?: string; clientId?: string },
): void {}

export function configureErrorReports(_tracking: boolean, _accountId: string | null = null): void {}

export function webReportsEnabled(): boolean {
  return false;
}

export function webReportsAgreed(): boolean {
  return false;
}

export function configureWebReports(
  _user: Pick<CentralAuthUser, "id" | "email"> | null,
  _options?: { endpoint?: string; clientId?: string },
): void {}

export function webAnalyticsInstallId(): null {
  return null;
}

export function webKeepsOff(): boolean {
  return true;
}

export function setWebReportsEnabled(_value: boolean): boolean {
  return false;
}

export function webAccountPending(): null {
  return null;
}

export function setWebAccountPending(_value: boolean | null): void {}

export function reportNotification(_properties: FailureProperties): void {}

export function reportErrorBanner(_error: unknown, _operation: FailureProperties["operation"] = "other"): void {}
