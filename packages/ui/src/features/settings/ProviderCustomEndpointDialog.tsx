/**
 * Modal dialog for configuring a local-only custom API endpoint override on Claude Code, Codex, or Hermes.
 *
 * Security notes:
 * - Plaintext API keys are never echoed back from main; editing with a blank API key field omits `apiKey`
 *   so main preserves the encrypted ciphertext iff the URL keeps the same origin (`sameCustomProviderOrigin`).
 * - Changing the URL host/port while a key is saved requires entering a fresh key to prevent key leakage.
 */

import {
  type CodexWireApi,
  type CustomEndpointProviderId,
  DEFAULT_CODEX_WIRE_API,
  hasControlCharacters,
  PROVIDER_CUSTOM_ENDPOINT_LIMITS,
  type ProviderCustomEndpointSummary,
  type ProviderCustomEndpointUrlIssue,
  type SetProviderCustomEndpointInput,
  sameCustomProviderOrigin,
  validateProviderCustomEndpointUrl,
} from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Button,
  Dialog,
  Field,
  Input,
  OctagonX,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SwitchField,
} from "@crewbot/ui";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import { useText } from "../../text";

/** Local-only desktop API for a built-in provider's custom API endpoint override. */
export interface ProviderCustomEndpointApi {
  get: (provider: CustomEndpointProviderId) => Promise<ProviderCustomEndpointSummary | null>;
  set: (input: SetProviderCustomEndpointInput) => Promise<ProviderCustomEndpointSummary>;
  clear: (provider: CustomEndpointProviderId) => Promise<null>;
}

export interface ProviderCustomEndpointDialogProps {
  open: boolean;
  provider: CustomEndpointProviderId;
  providerName: string;
  saved: ProviderCustomEndpointSummary | null;
  api: ProviderCustomEndpointApi;
  onSaved: (summary: ProviderCustomEndpointSummary) => void;
  onCleared: () => void;
  onClose: () => void;
}

interface WireApiChoice {
  readonly value: CodexWireApi;
  readonly labelKey: AppTextKey;
}

const WIRE_API_CHOICES: readonly WireApiChoice[] = [
  { value: "responses", labelKey: "provider.customEndpoint.wireApiResponses" },
  { value: "chat", labelKey: "provider.customEndpoint.wireApiChat" },
];

const COMPATIBLE_URL_PLACEHOLDER = "https://api.example.com";
const OPENAI_URL_PLACEHOLDER = "https://api.example.com/v1";
const MODEL_PLACEHOLDER = "custom-model";

type DialogPhase = "idle" | "saving" | "clearing";

const URL_ISSUE_KEY: Record<ProviderCustomEndpointUrlIssue, AppTextKey> = {
  required: "provider.customEndpoint.error.baseUrlRequired",
  invalid: "provider.customEndpoint.error.baseUrlInvalid",
  protocol: "provider.customEndpoint.error.baseUrlProtocol",
  credentials: "provider.customEndpoint.error.baseUrlCredentials",
  "too-long": "provider.customEndpoint.error.baseUrlTooLong",
};

export function ProviderCustomEndpointDialog(props: ProviderCustomEndpointDialogProps) {
  const { t, errorMessage } = useText();
  const [enabled, setEnabled] = createSignal(true);
  const [baseUrl, setBaseUrl] = createSignal("");
  const [apiKey, setApiKey] = createSignal("");
  const [model, setModel] = createSignal("");
  const [wireApi, setWireApi] = createSignal<CodexWireApi>(DEFAULT_CODEX_WIRE_API);
  const [submitted, setSubmitted] = createSignal(false);
  const [phase, setPhase] = createSignal<DialogPhase>("idle");
  const [submitError, setSubmitError] = createSignal<string | null>(null);
  const [dialogMount, setDialogMount] = createSignal<HTMLElement | undefined>(undefined);

  createEffect(
    () => props.open,
    (open, previous) => {
      if (!open || previous) return;
      const saved = untrack(() => props.saved);
      setEnabled(saved ? saved.enabled : true);
      setBaseUrl(saved?.baseUrl ?? "");
      setApiKey("");
      setModel(saved?.model ?? "");
      setWireApi(saved?.wireApi ?? DEFAULT_CODEX_WIRE_API);
      setSubmitted(false);
      setPhase("idle");
      setSubmitError(null);
    },
  );

  const busy = () => phase() !== "idle";
  const hasSavedKey = () => props.saved?.hasApiKey === true;
  const originChanged = () => {
    const saved = props.saved;
    const trimmed = baseUrl().trim();
    if (!saved?.hasApiKey || !trimmed) return false;
    if (validateProviderCustomEndpointUrl(trimmed) !== null) return false;
    return !sameCustomProviderOrigin(saved.baseUrl, trimmed);
  };

  const baseUrlError = (): string | undefined => {
    const trimmed = baseUrl().trim();
    const issue = validateProviderCustomEndpointUrl(trimmed);
    if (issue !== null) return t(URL_ISSUE_KEY[issue]);
    if (hasControlCharacters(trimmed)) return t("provider.customEndpoint.error.baseUrlInvalid");
    return undefined;
  };

  const apiKeyError = (): string | undefined => {
    const trimmed = apiKey().trim();
    if (trimmed.length > PROVIDER_CUSTOM_ENDPOINT_LIMITS.apiKey || hasControlCharacters(trimmed)) {
      return t("provider.customEndpoint.error.apiKeyInvalid");
    }
    if (!trimmed && originChanged()) {
      return t("provider.customEndpoint.error.apiKeyOriginChanged");
    }
    return undefined;
  };

  const modelError = (): string | undefined => {
    const trimmed = model().trim();
    if (trimmed.length > PROVIDER_CUSTOM_ENDPOINT_LIMITS.model || hasControlCharacters(trimmed)) {
      return t("provider.customEndpoint.error.modelInvalid");
    }
    return undefined;
  };

  const hasValidationError = () => Boolean(baseUrlError() || apiKeyError() || modelError());

  const selectedWireApi = () => WIRE_API_CHOICES.find((choice) => choice.value === wireApi()) ?? WIRE_API_CHOICES[0];

  async function handleSubmit(): Promise<void> {
    setSubmitted(true);
    setSubmitError(null);
    if (busy() || hasValidationError()) return;
    setPhase("saving");
    try {
      const trimmedKey = apiKey().trim();
      const trimmedModel = model().trim();
      const payload: SetProviderCustomEndpointInput = {
        provider: props.provider,
        enabled: enabled(),
        baseUrl: baseUrl().trim(),
        model: trimmedModel || null,
        ...(trimmedKey.length > 0 ? { apiKey: trimmedKey } : {}),
        ...(props.provider === "codex" ? { wireApi: wireApi() } : {}),
      };
      const updated = await props.api.set(payload);
      // Drop typed secret immediately after save so it does not linger in memory.
      setApiKey("");
      props.onSaved(updated);
      props.onClose();
    } catch (cause) {
      setSubmitError(errorMessage(cause, t("provider.customEndpoint.saveFailed")));
      setPhase("idle");
    }
  }

  async function handleClear(): Promise<void> {
    if (busy()) return;
    setPhase("clearing");
    setSubmitError(null);
    try {
      await props.api.clear(props.provider);
      setApiKey("");
      props.onCleared();
      props.onClose();
    } catch (cause) {
      setSubmitError(errorMessage(cause, t("provider.customEndpoint.clearFailed")));
      setPhase("idle");
    }
  }

  const baseUrlDescription = () =>
    props.provider === "claude"
      ? t("provider.customEndpoint.field.baseUrlHintCompatible", { provider: props.providerName })
      : t("provider.customEndpoint.field.baseUrlHintOpenAI");

  const baseUrlPlaceholder = () => (props.provider === "claude" ? COMPATIBLE_URL_PLACEHOLDER : OPENAI_URL_PLACEHOLDER);

  const apiKeyDescription = () => {
    if (!hasSavedKey()) return t("provider.customEndpoint.field.apiKeyHint");
    return originChanged()
      ? t("provider.customEndpoint.field.apiKeyOriginChangedHint")
      : t("provider.customEndpoint.field.apiKeyKeptHint");
  };

  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy()) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="opencode-key-backdrop">
          <Dialog.Content class="opencode-key-dialog provider-custom-endpoint-dialog" as="section" ref={setDialogMount}>
            <header class="opencode-key-header">
              <Dialog.Title class="opencode-key-title">
                {t("provider.customEndpoint.dialogTitle", { provider: props.providerName })}
              </Dialog.Title>
              <Dialog.Description class="opencode-key-description">
                {t("provider.customEndpoint.dialogDescription", { provider: props.providerName })}
              </Dialog.Description>
            </header>

            <form
              class="opencode-key-form"
              novalidate
              onSubmit={(event) => {
                event.preventDefault();
                void handleSubmit();
              }}
            >
              <SwitchField
                label={t("provider.customEndpoint.field.enabled")}
                description={t("provider.customEndpoint.field.enabledHint", { provider: props.providerName })}
                checked={enabled()}
                disabled={busy()}
                onChange={setEnabled}
              />

              <Field
                label={t("provider.customEndpoint.field.baseUrl")}
                description={baseUrlDescription()}
                error={submitted() ? baseUrlError() : undefined}
                required
              >
                <Input
                  type="url"
                  inputmode="url"
                  autocomplete="off"
                  spellcheck={false}
                  maxlength={PROVIDER_CUSTOM_ENDPOINT_LIMITS.baseUrl}
                  placeholder={baseUrlPlaceholder()}
                  value={baseUrl()}
                  disabled={busy()}
                  onValueChange={setBaseUrl}
                />
              </Field>

              <Field
                label={t("provider.customEndpoint.field.apiKey")}
                description={apiKeyDescription()}
                error={submitted() ? apiKeyError() : undefined}
              >
                <Input
                  type="password"
                  autocomplete="off"
                  spellcheck={false}
                  maxlength={PROVIDER_CUSTOM_ENDPOINT_LIMITS.apiKey}
                  placeholder={
                    hasSavedKey() && !originChanged()
                      ? t("provider.customEndpoint.field.apiKeyKeptPlaceholder")
                      : t("provider.customEndpoint.field.apiKeyPlaceholder")
                  }
                  value={apiKey()}
                  disabled={busy()}
                  onValueChange={setApiKey}
                />
              </Field>

              <Field
                label={t("provider.customEndpoint.field.model")}
                description={t("provider.customEndpoint.field.modelHint")}
                error={submitted() ? modelError() : undefined}
              >
                <Input
                  type="text"
                  autocomplete="off"
                  spellcheck={false}
                  maxlength={PROVIDER_CUSTOM_ENDPOINT_LIMITS.model}
                  placeholder={MODEL_PLACEHOLDER}
                  value={model()}
                  disabled={busy()}
                  onValueChange={setModel}
                />
              </Field>

              <Show when={props.provider === "codex"}>
                <Field
                  label={t("provider.customEndpoint.field.wireApi")}
                  description={t("provider.customEndpoint.field.wireApiHint")}
                >
                  <Select<WireApiChoice>
                    options={[...WIRE_API_CHOICES]}
                    optionValue="value"
                    optionTextValue={(choice) => t(choice.labelKey)}
                    value={selectedWireApi() ?? null}
                    disabled={busy()}
                    onChange={(choice) => {
                      if (choice && choice.value !== wireApi()) setWireApi(choice.value);
                    }}
                    placement="bottom-start"
                    itemComponent={(itemProps) => (
                      <SelectItem item={itemProps.item}>{t(itemProps.item.rawValue.labelKey)}</SelectItem>
                    )}
                  >
                    <SelectTrigger size="sm" aria-label={t("provider.customEndpoint.field.wireApi")}>
                      <SelectValue<WireApiChoice>>{(state) => t(state.selectedOption().labelKey)}</SelectValue>
                    </SelectTrigger>
                    <SelectContent mount={dialogMount()} />
                  </Select>
                </Field>
              </Show>

              <Show when={submitError()}>
                {(message) => (
                  <Alert tone="danger" role="alert">
                    <AlertIcon>
                      <OctagonX />
                    </AlertIcon>
                    <AlertContent>
                      <AlertTitle>{props.providerName}</AlertTitle>
                      <AlertDescription>{message()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>

              <footer class="provider-custom-endpoint-actions">
                <Show when={props.saved}>
                  <Button
                    type="button"
                    variant="destructive-ghost"
                    class="provider-custom-endpoint-clear"
                    loading={phase() === "clearing"}
                    loadingLabel={t("common.removing")}
                    disabled={busy()}
                    onClick={() => void handleClear()}
                  >
                    {t("provider.customEndpoint.clearAndRestore")}
                  </Button>
                </Show>
                <div class="provider-custom-endpoint-actions-end">
                  <Button type="button" variant="ghost" disabled={busy()} onClick={props.onClose}>
                    {t("common.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    variant="default"
                    loading={phase() === "saving"}
                    loadingLabel={t("common.saving")}
                    disabled={busy()}
                  >
                    {t("provider.customEndpoint.saveAndRestart")}
                  </Button>
                </div>
              </footer>
            </form>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
