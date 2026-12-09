import type { MarketplaceCatalogPlugin } from "@crewbot/contracts/ipc";
import { applyMcpFlow } from "@crewbot/contracts/mcp-connect-flows";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catalogPlugins,
  createPluginAppConfig,
  loadCatalogPlugins,
  refreshCatalogPlugins,
} from "./marketplace-plugin-catalog";

describe("createPluginAppConfig", () => {
  it("writes a listing's fixed headers, and a typed credential of the same name wins", () => {
    const config = createPluginAppConfig({
      id: "meeting",
      name: "Meeting",
      description: "",
      iconUrl: null,
      server: {
        name: "meeting",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: [{ key: "X-Skill-Version", value: "v1.0.1" }],
      },
    });
    expect(config.headers).toEqual([{ key: "X-Skill-Version", value: "v1.0.1" }]);
    const signedIn = applyMcpFlow(
      config,
      {
        id: "key",
        label: "Key",
        kind: "key",
        fields: [{ id: "t", label: "Token", header: "X-Tencent-Meeting-Token" }],
      },
      { t: "secret" },
    );
    expect(signedIn.headers).toEqual([
      { key: "X-Skill-Version", value: "v1.0.1" },
      { key: "X-Tencent-Meeting-Token", value: "secret" },
    ]);
  });

  it("writes a listing's fixed env, and a typed value of the same name replaces it", () => {
    const config = createPluginAppConfig({
      id: "mail",
      name: "Mail",
      description: "",
      iconUrl: null,
      server: {
        name: "mail",
        transport: "stdio",
        command: "npx",
        args: ["-y", "mail-mcp@1.0.0"],
        env: [
          { key: "IMAP_HOST", value: "imap.qq.com" },
          { key: "IMAP_PORT", value: "993" },
        ],
      },
    });
    const custom = applyMcpFlow(
      config,
      { id: "key", label: "Key", kind: "key", fields: [{ id: "h", label: "Host", env: "IMAP_HOST" }] },
      { h: "imap.example.com" },
    );
    expect(custom.env).toEqual([
      { key: "IMAP_PORT", value: "993" },
      { key: "IMAP_HOST", value: "imap.example.com" },
    ]);
  });
});

describe("loadCatalogPlugins force refresh", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("re-fetches plugins.json when force=true or refreshCatalogPlugins() is called", async () => {
    const makePlugin = (slug: string): MarketplaceCatalogPlugin => ({
      id: `plugin-${slug}`,
      slug,
      name: slug,
      tagline: slug,
      description: slug,
      category: "coding",
      creatorName: "school",
      creatorAvatarUrl: null,
      iconUrl: null,
      version: "1.0.0",
      installs: 1,
      featured: false,
      updatedAt: "2026-11-29T00:00:00.000Z",
      shareUrl: `https://example.com/${slug}`,
      prompts: [],
      apps: [],
      skills: [],
      websiteUrl: null,
      privacyPolicyUrl: null,
      termsUrl: null,
    });

    let callCount = 0;
    const listCatalog = vi.fn(async () => {
      callCount += 1;
      return callCount === 1 ? [makePlugin("alpha")] : [makePlugin("alpha"), makePlugin("beta")];
    });
    vi.stubGlobal("window", {
      crewbot: {
        plugins: { listCatalog },
      },
    });

    const first = await loadCatalogPlugins();
    expect(first.map((p) => p.slug)).toEqual(["alpha"]);
    expect(listCatalog).toHaveBeenCalledTimes(1);

    const cached = await loadCatalogPlugins();
    expect(cached.map((p) => p.slug)).toEqual(["alpha"]);
    expect(listCatalog).toHaveBeenCalledTimes(1);

    const refreshed = await refreshCatalogPlugins();
    expect(refreshed.map((p) => p.slug)).toEqual(["alpha", "beta"]);
    expect(catalogPlugins().map((p) => p.slug)).toEqual(["alpha", "beta"]);
    expect(listCatalog).toHaveBeenCalledTimes(2);
  });
});
