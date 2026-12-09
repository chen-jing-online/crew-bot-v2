import { BRAND_NAME } from "@crewbot/contracts/brand";
import { sourceText } from "@crewbot/i18n/source";
import { OAuthMetadataSchema } from "@modelcontextprotocol/sdk/shared/auth.js";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { runCauseEffect } from "./effect-boundary";
import { McpOAuth, type McpOAuthStorage } from "./mcp-oauth-provider";

const REDIRECT = "http://127.0.0.1:28417/mcp-auth";
const LISTENER = sourceText("error.backend.mcpSignInListenerUnavailable");

function memory(): McpOAuthStorage {
  return {
    read: () => null,
    write: () => Effect.void,
    clear: () => Effect.void,
  };
}

function clientMetadataUrl(provider: { clientMetadataUrl?: unknown }): string | undefined {
  return typeof provider.clientMetadataUrl === "string" ? provider.clientMetadataUrl : undefined;
}

const discovery = {
  authorizationServerUrl: "https://auth.example",
  authorizationServerMetadata: OAuthMetadataSchema.parse({
    issuer: "https://auth.example",
    authorization_endpoint: "https://auth.example/authorize",
    token_endpoint: "https://auth.example/token",
    response_types_supported: ["code"],
  }),
};

async function saveDiscovery(provider: {
  saveDiscoveryState?: ((state: typeof discovery) => void | Promise<void>) | undefined;
}): Promise<void> {
  const save = provider.saveDiscoveryState;
  if (!save) throw new Error("expected saveDiscoveryState");
  await save.call(provider, discovery);
}

describe("MCP sign-in without a hosted client document", () => {
  it("stops before discovery or a browser when the loopback listener did not bind", async () => {
    let fetches = 0;
    let opened = 0;
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(() => {
      fetches += 1;
      return Promise.resolve(new Response(null, { status: 500 }));
    }, original);
    const oauth = new McpOAuth({
      storage: memory(),
      openExternal: () => {
        opened += 1;
        return Promise.resolve();
      },
      redirectUrl: REDIRECT,
      listenerError: LISTENER,
      hostedClientMetadata: false,
    });
    try {
      const signIn = oauth.signIn("https://mcp.example/sse");
      if (!signIn) throw new Error("expected a sign-in");
      await expect(runCauseEffect(signIn.begin())).rejects.toThrow(LISTENER);
      await expect(runCauseEffect(signIn.complete())).rejects.toThrow(LISTENER);
      expect(oauth.redirectUrl).toBe(REDIRECT);
      expect(fetches).toBe(0);
      expect(opened).toBe(0);
    } finally {
      globalThis.fetch = original;
      await Effect.runPromise(oauth.close());
    }
  });

  it("does not name the hosted client document for a server with no registration endpoint", async () => {
    const oauth = new McpOAuth({
      storage: memory(),
      openExternal: () => Promise.resolve(),
      redirectUrl: REDIRECT,
      hostedClientMetadata: false,
    });
    try {
      const signIn = oauth.signIn("https://mcp.example/sse");
      if (!signIn) throw new Error("expected a sign-in");
      await saveDiscovery(signIn.provider);
      expect(clientMetadataUrl(signIn.provider)).toBeUndefined();
      expect(signIn.provider.redirectUrl).toBe(REDIRECT);
    } finally {
      await Effect.runPromise(oauth.close());
    }
  });

  it("omits hosted client metadata URL and official website metadata when unconfigured", async () => {
    const oauth = new McpOAuth({
      storage: memory(),
      openExternal: () => Promise.resolve(),
      redirectUrl: REDIRECT,
    });
    try {
      const signIn = oauth.signIn("https://mcp.example/sse");
      if (!signIn) throw new Error("expected a sign-in");
      await saveDiscovery(signIn.provider);
      expect(clientMetadataUrl(signIn.provider)).toBeUndefined();
      const metadata = signIn.provider.clientMetadata;
      expect(metadata.client_name).toBe(BRAND_NAME);
      expect(metadata.client_uri).toBeUndefined();
      expect(metadata.logo_uri).toBeUndefined();
    } finally {
      await Effect.runPromise(oauth.close());
    }
  });
});
