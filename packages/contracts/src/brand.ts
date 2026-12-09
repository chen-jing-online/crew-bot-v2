export const BRAND_NAME = "crew bot";
export const BRAND_COPYRIGHT_OWNER = "zzyxiangnian";
export const BRAND_COPYRIGHT = `Copyright © 2026 ${BRAND_COPYRIGHT_OWNER}`;
/** Set to the official site origin (e.g. "https://example.com") once the website is live. */
export const BRAND_WEBSITE_ORIGIN: string | null = null;

export interface BrandPublicUrls {
  readonly website: string | null;
  readonly download: string | null;
  readonly changelog: string | null;
  readonly guides: string | null;
  readonly terms: string | null;
  readonly privacy: string | null;
  readonly releases: string | null;
  readonly troubleshooting: string | null;
  readonly mcpClientMetadata: string | null;
  readonly mcpLogo: string | null;
}

export const BRAND_PUBLIC_URLS: BrandPublicUrls = {
  website: BRAND_WEBSITE_ORIGIN,
  download: BRAND_WEBSITE_ORIGIN ? `${BRAND_WEBSITE_ORIGIN}/download` : null,
  changelog: BRAND_WEBSITE_ORIGIN ? `${BRAND_WEBSITE_ORIGIN}/changelog` : null,
  guides: BRAND_WEBSITE_ORIGIN ? `${BRAND_WEBSITE_ORIGIN}/guides` : null,
  terms: BRAND_WEBSITE_ORIGIN ? `${BRAND_WEBSITE_ORIGIN}/terms` : null,
  privacy: BRAND_WEBSITE_ORIGIN ? `${BRAND_WEBSITE_ORIGIN}/privacy` : null,
  releases: null,
  troubleshooting: null,
  mcpClientMetadata: BRAND_WEBSITE_ORIGIN ? `${BRAND_WEBSITE_ORIGIN}/oauth/mcp-client.json` : null,
  mcpLogo: BRAND_WEBSITE_ORIGIN ? `${BRAND_WEBSITE_ORIGIN}/icon-512x512.png` : null,
};
