import { PERSONAL_LOCAL_MODE } from "@crewbot/contracts/personal-local-mode";

/**
 * The public crew bot site on the rail logo. Personal local mode drops it. A caller that is not
 * that build keeps the address.
 */
export function railLogoHref(href: string | undefined): string | undefined {
  if (PERSONAL_LOCAL_MODE) return undefined;
  return href;
}
