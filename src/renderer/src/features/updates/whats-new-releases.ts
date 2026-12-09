import type { TranslatedLocale } from "@crewbot/i18n";
import type { WhatsNewRelease } from "@crewbot/ui/features/updates/whats-new";
import { z } from "zod";
import zhUrl from "./whats-new/zh.json?url&no-inline";
import { releaseVersion } from "./whats-new-history";
import notesUrl from "./whats-new-releases.json?url&no-inline";

const TRANSLATED_NOTES_URLS: Record<Exclude<TranslatedLocale, "en">, string> = {
  zh: zhUrl,
};

const releaseSchema = z.object({
  version: z.string().refine((value) => releaseVersion(value) !== null),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notices: z.array(z.string()),
  groups: z.array(z.object({ type: z.enum(["added", "changed", "fixed"]), items: z.array(z.string()) })),
});

/** Decode the bundled editorial data at its read boundary. Never load commits or remote fallback text. */
const whatsNewReleasesSchema = z.array(releaseSchema);

async function loadNotes(url: string, signal: AbortSignal): Promise<WhatsNewRelease[]> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Release notes are unavailable.");
  return whatsNewReleasesSchema.parse(await response.json());
}

/**
 * The release notes in `locale`. A release with no translation keeps its English text, so an old
 * release or a missing file never removes notes. Each retry reads the assets again. The URLs point
 * into the installed app, not a remote service.
 */
export async function loadWhatsNewReleases(signal: AbortSignal, locale: TranslatedLocale): Promise<WhatsNewRelease[]> {
  if (locale === "en") return loadNotes(notesUrl, signal);
  const [english, translated] = await Promise.all([
    loadNotes(notesUrl, signal),
    loadNotes(TRANSLATED_NOTES_URLS[locale], signal).catch(() => []),
  ]);
  const byVersion = new Map(translated.map((release) => [release.version, release]));
  return english.map((release) => byVersion.get(release.version) ?? release);
}
