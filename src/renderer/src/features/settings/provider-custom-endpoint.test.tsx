import type {
  AgentProviderId,
  CustomEndpointProviderId,
  ProviderCustomEndpointSummary,
  SetProviderCustomEndpointInput,
} from "@crewbot/contracts/ipc";
import type { ProviderPickerOption } from "@crewbot/ui/components/ProviderPicker";
import {
  type ProviderCustomEndpointApi,
  ProviderSettingsPage,
} from "@crewbot/ui/features/settings/ProviderSettingsPage";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";

function providerOption(id: AgentProviderId, name: string): ProviderPickerOption {
  return {
    id,
    name,
    state: "available",
    runtimeStatus: { phase: "ready", progress: 100, message: null, version: "1.0.0" },
  };
}

const ALL_TEST_OPTIONS: ProviderPickerOption[] = [
  providerOption("claude", "Claude Code"),
  providerOption("codex", "Codex"),
  providerOption("hermes", "Hermes"),
  providerOption("grok", "Grok"),
  providerOption("kimi", "Kimi"),
  providerOption("opencode", "OpenCode"),
];

function createStubEndpointApi(initial?: Partial<Record<CustomEndpointProviderId, ProviderCustomEndpointSummary>>) {
  const store = new Map<CustomEndpointProviderId, ProviderCustomEndpointSummary>();
  if (initial) {
    for (const value of Object.values(initial)) {
      if (value) store.set(value.provider, { ...value });
    }
  }
  const get = vi.fn(async (provider: CustomEndpointProviderId) => {
    const entry = store.get(provider);
    return entry ? { ...entry } : null;
  });
  const set = vi.fn(async (input: SetProviderCustomEndpointInput) => {
    const prev = store.get(input.provider) ?? null;
    const next: ProviderCustomEndpointSummary = {
      provider: input.provider,
      enabled: input.enabled,
      baseUrl: input.baseUrl.trim(),
      model: input.model?.trim() || null,
      ...(input.provider === "codex" ? { wireApi: input.wireApi ?? "responses" } : {}),
      hasApiKey:
        input.apiKey === null
          ? false
          : typeof input.apiKey === "string" && input.apiKey.trim().length > 0
            ? true
            : Boolean(prev?.hasApiKey),
    };
    store.set(input.provider, next);
    return { ...next };
  });
  const clear = vi.fn(async (provider: CustomEndpointProviderId) => {
    store.delete(provider);
    return null;
  });
  const api: ProviderCustomEndpointApi = { get, set, clear };
  return { api, get, set, clear };
}

afterEach(() => {
  cleanup();
});

describe("ProviderSettingsPage custom API endpoint section", () => {
  it("shows the custom API endpoint card only for claude, codex, and hermes (and hides on other providers or remote)", async () => {
    for (const supported of ["claude", "codex", "hermes"] as const) {
      const { api } = createStubEndpointApi();
      render(() => (
        <StaticI18nProvider locale="en">
          <ProviderSettingsPage options={ALL_TEST_OPTIONS} customEndpointApi={api} initialProvider={supported} />
        </StaticI18nProvider>
      ));
      expect(await screen.findByText("Custom API endpoint")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Configure custom API" })).toBeInTheDocument();
      cleanup();
    }

    for (const unsupported of ["grok", "kimi", "opencode"] as const) {
      const { api } = createStubEndpointApi();
      render(() => (
        <StaticI18nProvider locale="en">
          <ProviderSettingsPage options={ALL_TEST_OPTIONS} customEndpointApi={api} initialProvider={unsupported} />
        </StaticI18nProvider>
      ));
      expect(screen.queryByText("Custom API endpoint")).not.toBeInTheDocument();
      cleanup();
    }

    // Remote/Web (no customEndpointApi) hides the card even on claude.
    render(() => (
      <StaticI18nProvider locale="en">
        <ProviderSettingsPage options={ALL_TEST_OPTIONS} initialProvider="claude" />
      </StaticI18nProvider>
    ));
    expect(screen.queryByText("Custom API endpoint")).not.toBeInTheDocument();
  });

  it("validates URL protocol/credentials and blocks cross-origin edit without re-entering API key", async () => {
    const { api, set } = createStubEndpointApi({
      claude: {
        provider: "claude",
        enabled: true,
        baseUrl: "https://relay.example.com/v1",
        model: "relay-pro-4",
        hasApiKey: true,
      },
    });

    render(() => (
      <StaticI18nProvider locale="en">
        <ProviderSettingsPage options={ALL_TEST_OPTIONS} customEndpointApi={api} initialProvider="claude" />
      </StaticI18nProvider>
    ));

    expect(await screen.findByText("https://relay.example.com/v1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const urlInput = await screen.findByLabelText(/Base URL/i);
    const submitButton = screen.getByRole("button", { name: "Save and restart provider" });

    // Non-localhost plain HTTP is rejected.
    fireEvent.input(urlInput, { target: { value: "http://remote.example.com" } });
    fireEvent.click(submitButton);
    expect(await screen.findByText(/Use https:\/\/, or http:\/\/ only for localhost/i)).toBeInTheDocument();
    expect(set).not.toHaveBeenCalled();

    // Changing origin while leaving API key blank is rejected before IPC.
    fireEvent.input(urlInput, { target: { value: "https://different-host.example.org/v1" } });
    fireEvent.click(submitButton);
    expect(await screen.findByText(/Base URL origin changed/i)).toBeInTheDocument();
    expect(set).not.toHaveBeenCalled();
  });

  it("omits apiKey when editing a same-origin endpoint with blank key and restores official on clear", async () => {
    const { api, set, clear } = createStubEndpointApi({
      codex: {
        provider: "codex",
        enabled: true,
        baseUrl: "https://gateway.example.com/v1",
        model: "codex-relay-1",
        wireApi: "responses",
        hasApiKey: true,
      },
    });

    render(() => (
      <StaticI18nProvider locale="en">
        <ProviderSettingsPage options={ALL_TEST_OPTIONS} customEndpointApi={api} initialProvider="codex" />
      </StaticI18nProvider>
    ));

    expect(await screen.findByText("https://gateway.example.com/v1")).toBeInTheDocument();
    expect(screen.getByText("Enabled")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    // Codex dialog exposes Wire API protocol selector and keeps API key field blank.
    expect(await screen.findByText("Wire API protocol")).toBeInTheDocument();
    const apiKeyInput = screen.getByLabelText("API key");
    expect(apiKeyInput).toHaveValue("");

    const modelInput = screen.getByLabelText(/Default model ID/i);
    fireEvent.input(modelInput, { target: { value: "codex-relay-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and restart provider" }));

    await waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    const submittedPayload = set.mock.calls[0]?.[0];
    expect(submittedPayload).toEqual({
      provider: "codex",
      enabled: true,
      baseUrl: "https://gateway.example.com/v1",
      model: "codex-relay-2",
      wireApi: "responses",
    });
    expect("apiKey" in (submittedPayload ?? {})).toBe(false);

    // Clicking Restore official on card calls clear and returns to Official endpoint view.
    await waitFor(() => expect(screen.getByText(/Model: codex-relay-2/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Restore official" }));

    await waitFor(() => expect(clear).toHaveBeenCalledWith("codex"));
    expect(await screen.findByText("Official endpoint")).toBeInTheDocument();
  });

  it("pre-fills saved endpoint fields when opening the dialog via initialCustomEndpointDialogOpen", async () => {
    const { api } = createStubEndpointApi({
      codex: {
        provider: "codex",
        enabled: true,
        baseUrl: "https://gateway.example.com/v1",
        model: "codex-relay-1",
        wireApi: "responses",
        hasApiKey: true,
      },
    });

    render(() => (
      <StaticI18nProvider locale="en">
        <ProviderSettingsPage
          options={ALL_TEST_OPTIONS}
          customEndpointApi={api}
          initialProvider="codex"
          initialCustomEndpointDialogOpen
        />
      </StaticI18nProvider>
    ));

    const urlInput = await screen.findByLabelText(/Base URL/i);
    await waitFor(() => expect(urlInput).toHaveValue("https://gateway.example.com/v1"));
    expect(screen.getByLabelText(/Default model ID/i)).toHaveValue("codex-relay-1");
    expect(screen.getByRole("button", { name: "Restore official (clear)" })).toBeInTheDocument();
  });
});
