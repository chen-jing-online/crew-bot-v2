import { agentProviderDescriptor } from "@crewbot/contracts/agent-providers";
import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import type {
  AccountUsage,
  AgentModelId,
  AgentProviderId,
  AgentReasoningEffort,
  AgentStatus,
  AvatarColor,
  AvatarHue,
  ClientAgentModelOption,
  CustomAgentSummary,
  CustomProviderSummary,
  ProviderRuntimeStatus,
} from "@crewbot/contracts/ipc";
import type { AppTextKey, AppTranslate } from "@crewbot/i18n";
import { Button, Dialog, Field, IconButton, Input, Popover, Textarea } from "@crewbot/ui";
import type { ExpressionId } from "@norbert_bodziony/bloub";
import { createSignal, For, Show } from "solid-js";
import {
  AVATAR_EXPRESSIONS,
  avatarHueForColor,
  avatarSeedForFace,
  bloubAvatarProfile,
  NEO_CHARM_SILHOUETTES,
  PICKER_BASIC_SILHOUETTES,
  SMOOTH_ROUNDED_SILHOUETTES,
  type SupportedAvatarSilhouetteId,
} from "../../bloub-avatar";
import { ProviderModelPicker } from "../../components/ProviderModelPicker";
import { ChevronRight, Shuffle, Sparkles, X } from "../../icons";
import { currentText, useText } from "../../text";
import { AgentAvatar } from "./AgentAvatar";
import { BloubAvatarPicker, randomFlatAvatarFace } from "./BloubAvatarPicker";
import { InstructionsLimit, instructionsTooLong } from "./InstructionsLimit";

export interface FirstAgentDraft {
  name: string;
  purpose: string;
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  /** The exact colour, which wins over `avatarHue`. Absent or null: `avatarHue` is the colour. */
  avatarColor?: AvatarColor | null | undefined;
  suggestionId: string | null;
  provider: AgentProviderId;
  model: AgentModelId;
  /** The reasoning level the user chose. Absent, the agent starts on the model's default level. */
  reasoningEffort?: AgentReasoningEffort | undefined;
  /** The account of `provider` the agent starts on. Absent, the provider's own sign-in. */
  providerAccountId?: string | undefined;
}

/**
 * A suggested agent. The name, description and purpose are catalog keys: selecting the suggestion
 * copies their text in the interface language into the draft, so the created agent gets that text.
 */
export interface FirstAgentSuggestion {
  id: string;
  nameKey: AppTextKey;
  descriptionKey: AppTextKey;
  purposeKey: AppTextKey;
  avatarSeed: string;
  avatarHue: AvatarHue;
  animationOffset: number;
}

export interface FirstAgentSetupProps {
  value: FirstAgentDraft;
  suggestions: FirstAgentSuggestion[];
  mode?: "first" | "additional";
  submitting?: boolean;
  error?: string | null;
  /** Starts with the template disclosure expanded (used in stories/tests). */
  initialTemplatesOpen?: boolean | undefined;
  /** The live catalog behind the model picker. Absent, the form keeps no model choice. */
  modelOptions?: ClientAgentModelOption[] | undefined;
  agentStatus?: AgentStatus | undefined;
  /** Lets the model picker choose an account of a provider with more than one. */
  accountChoice?: boolean | undefined;
  /** The plan readings that mark the spent models of each account in the picker. */
  accountUsage?: AccountUsage | null | undefined;
  runtimeStatuses?: Partial<Record<AgentProviderId, ProviderRuntimeStatus>> | undefined;
  customProviders?: readonly CustomProviderSummary[] | undefined;
  /** The user's own ACP agents on this computer, for the model picker's Custom tab. */
  customAgents?: readonly CustomAgentSummary[] | undefined;
  onDownloadProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onCancelProviderDownload?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onConnectProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onAddCustomProvider?: ((trigger: HTMLElement) => void) | undefined;
  /** Opens the provider settings from a plus button in the model picker. */
  onManageProviders?: ((trigger: HTMLElement) => void) | undefined;
  onChange: (value: FirstAgentDraft) => void;
  onSubmit: (value: FirstAgentDraft) => void | Promise<void>;
  onCancel?: (() => void) | undefined;
}

const FIRST_AGENT_FACES: ReadonlyArray<{ shape: SupportedAvatarSilhouetteId; expression: ExpressionId }> = [
  { shape: "cercle", expression: "attentif" },
  { shape: "pillow", expression: "curieux" },
  { shape: "triangle", expression: "neutre" },
  { shape: "hexagone", expression: "surpris" },
  { shape: "shield", expression: "attentif" },
  { shape: "galet", expression: "curieux" },
  { shape: "pentagone", expression: "neutre" },
  { shape: "mochi", expression: "attentif" },
  { shape: "losange", expression: "curieux" },
  { shape: "nuage", expression: "surpris" },
  { shape: "clover", expression: "neutre" },
  { shape: "daruma", expression: "curieux" },
];

const FIRST_AGENT_DRAFT_SHAPES: readonly SupportedAvatarSilhouetteId[] = [
  ...PICKER_BASIC_SILHOUETTES,
  ...NEO_CHARM_SILHOUETTES,
  ...SMOOTH_ROUNDED_SILHOUETTES,
];

export const FIRST_AGENT_AVATAR_SEEDS = FIRST_AGENT_FACES.map((face) => avatarSeedForFace("first-bot", face, "flat"));

/** A new agent has no id yet, so the draft face seed starts with this prefix. */
const FIRST_AGENT_SEED_PREFIX = "first-bot";

/** Kept referenced so `i18n:check` sees these pre-existing English keys as claimed. */
export const RETAINED_AGENT_SETUP_KEYS: readonly AppTextKey[] = ["agent.setup.suggestions"];

/**
 * A new draft. Its name is the default name in the interface language when the draft is made: the
 * name is the user's value from then on, and becomes the created agent's name.
 */
export function createFirstAgentDraft(random: () => number = Math.random): FirstAgentDraft {
  const shape =
    FIRST_AGENT_DRAFT_SHAPES[Math.floor(random() * FIRST_AGENT_DRAFT_SHAPES.length)] ??
    FIRST_AGENT_DRAFT_SHAPES[0] ??
    "cercle";
  const expression =
    AVATAR_EXPRESSIONS[Math.floor(random() * AVATAR_EXPRESSIONS.length)] ?? AVATAR_EXPRESSIONS[0] ?? "attentif";
  return {
    name: currentText().t("agent.setup.nameFallback"),
    purpose: "",
    avatarSeed: avatarSeedForFace(FIRST_AGENT_SEED_PREFIX, { shape, expression }, "flat"),
    avatarHue: null,
    suggestionId: null,
    provider: "codex",
    model: agentProviderDescriptor("codex").defaultModel,
  };
}

export const FIRST_AGENT_SUGGESTIONS: FirstAgentSuggestion[] = [
  {
    id: "inbox-helper",
    nameKey: "agent.setup.suggestion.inboxHelper.name",
    descriptionKey: "agent.setup.suggestion.inboxHelper.description",
    purposeKey: "agent.setup.suggestion.inboxHelper.purpose",
    avatarSeed: avatarSeedForFace(FIRST_AGENT_SEED_PREFIX, { shape: "cercle", expression: "heureux" }, "flat"),
    avatarHue: 320,
    animationOffset: 0.15,
  },
  {
    id: "trip-planner",
    nameKey: "agent.setup.suggestion.tripPlanner.name",
    descriptionKey: "agent.setup.suggestion.tripPlanner.description",
    purposeKey: "agent.setup.suggestion.tripPlanner.purpose",
    avatarSeed: avatarSeedForFace(FIRST_AGENT_SEED_PREFIX, { shape: "galet", expression: "curieux" }, "flat"),
    avatarHue: 215,
    animationOffset: 0.65,
  },
  {
    id: "personal-organizer",
    nameKey: "agent.setup.suggestion.personalOrganizer.name",
    descriptionKey: "agent.setup.suggestion.personalOrganizer.description",
    purposeKey: "agent.setup.suggestion.personalOrganizer.purpose",
    avatarSeed: avatarSeedForFace(FIRST_AGENT_SEED_PREFIX, { shape: "mochi", expression: "attentif" }, "flat"),
    avatarHue: 55,
    animationOffset: 1.2,
  },
  {
    id: "shopping-scout",
    nameKey: "agent.setup.suggestion.shoppingScout.name",
    descriptionKey: "agent.setup.suggestion.shoppingScout.description",
    purposeKey: "agent.setup.suggestion.shoppingScout.purpose",
    avatarSeed: avatarSeedForFace(FIRST_AGENT_SEED_PREFIX, { shape: "nuage", expression: "excite" }, "flat"),
    avatarHue: 150,
    animationOffset: 1.8,
  },
  {
    id: "writing-partner",
    nameKey: "agent.setup.suggestion.writingPartner.name",
    descriptionKey: "agent.setup.suggestion.writingPartner.description",
    purposeKey: "agent.setup.suggestion.writingPartner.purpose",
    avatarSeed: avatarSeedForFace(FIRST_AGENT_SEED_PREFIX, { shape: "pentagone", expression: "fier" }, "flat"),
    avatarHue: 30,
    animationOffset: 2.45,
  },
  {
    id: "learning-coach",
    nameKey: "agent.setup.suggestion.learningCoach.name",
    descriptionKey: "agent.setup.suggestion.learningCoach.description",
    purposeKey: "agent.setup.suggestion.learningCoach.purpose",
    avatarSeed: avatarSeedForFace(FIRST_AGENT_SEED_PREFIX, { shape: "pillow", expression: "hilare" }, "flat"),
    avatarHue: 245,
    animationOffset: 3.15,
  },
];

function matchesSuggestion(draft: FirstAgentDraft, suggestion: FirstAgentSuggestion, t: AppTranslate): boolean {
  return (
    draft.name === t(suggestion.nameKey) &&
    draft.purpose === t(suggestion.purposeKey) &&
    draft.avatarSeed === suggestion.avatarSeed &&
    (draft.avatarColor ?? null) === null
  );
}

export function FirstAgentSetup(props: FirstAgentSetupProps) {
  const { t, sourceText } = useText();
  const [templatesOpen, setTemplatesOpen] = createSignal(Boolean(props.initialTemplatesOpen));
  const [avatarPickerOpen, setAvatarPickerOpen] = createSignal(false);
  let editAvatarButton: HTMLButtonElement | undefined;

  const canSubmit = () =>
    Boolean(props.value.name.trim()) && !instructionsTooLong(props.value.purpose) && !props.submitting;
  const currentFace = () =>
    bloubAvatarProfile(props.value.avatarSeed, props.value.avatarHue, props.value.avatarColor ?? null);
  const headingTitle = () =>
    props.mode === "additional" ? t("agent.setup.titleAdditional") : t("agent.setup.titleFirst");

  function updateDraft(updates: Partial<FirstAgentDraft>): void {
    if (props.submitting) return;
    const next = { ...props.value, ...updates };
    const selected = props.suggestions.find((suggestion) => suggestion.id === next.suggestionId);
    props.onChange({
      ...next,
      suggestionId: selected && matchesSuggestion(next, selected, t) ? selected.id : null,
    });
  }

  function selectFace(change: { shape?: SupportedAvatarSilhouetteId; expression?: ExpressionId }): void {
    const current = currentFace();
    const face = { shape: change.shape ?? current.shape, expression: change.expression ?? current.expression };
    const seed = avatarSeedForFace(FIRST_AGENT_SEED_PREFIX, face, "flat");
    const automatic = props.value.avatarHue === null && (props.value.avatarColor ?? null) === null;
    const seedColor = bloubAvatarProfile(seed, null).color;
    const lockedHue = automatic && seedColor !== current.color ? avatarHueForColor(current.color) : undefined;
    updateDraft({
      avatarSeed: seed,
      ...(lockedHue !== undefined && lockedHue !== null ? { avatarHue: lockedHue } : {}),
    });
  }

  function selectSuggestion(suggestion: FirstAgentSuggestion): void {
    if (props.submitting) return;
    props.onChange({
      name: t(suggestion.nameKey),
      purpose: t(suggestion.purposeKey),
      avatarSeed: suggestion.avatarSeed,
      avatarHue: suggestion.avatarHue,
      avatarColor: null,
      suggestionId: suggestion.id,
      provider: props.value.provider,
      model: props.value.model,
      reasoningEffort: props.value.reasoningEffort,
      providerAccountId: props.value.providerAccountId,
    });
    setTemplatesOpen(false);
  }

  const modelOption = (provider: AgentProviderId, model: AgentModelId) =>
    props.modelOptions?.find((option) => option.provider === provider && option.id === model);
  const reasoningEffort = () =>
    props.value.reasoningEffort ?? modelOption(props.value.provider, props.value.model)?.defaultReasoningEffort;

  function selectModel(
    model: AgentModelId,
    provider: AgentProviderId,
    accountId?: string | null,
    effort?: AgentReasoningEffort,
  ): void {
    const kept = effort ?? props.value.reasoningEffort;
    updateDraft({
      model,
      provider,
      providerAccountId: props.accountChoice ? (accountId ?? undefined) : undefined,
      reasoningEffort:
        kept && modelOption(provider, model)?.supportedReasoningEfforts.includes(kept) ? kept : undefined,
    });
  }

  const formContent = () => (
    <form
      class="new-agent-dialog-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit()) void props.onSubmit(props.value);
      }}
    >
      <header class="new-agent-dialog-header">
        <h2 id="first-agent-setup-title" class="new-agent-dialog-title">
          {headingTitle()}
        </h2>
        <Show when={props.mode === "additional" && props.onCancel}>
          <IconButton
            type="button"
            variant="ghost"
            size="icon-sm"
            label={t("common.close")}
            disabled={props.submitting}
            onClick={() => props.onCancel?.()}
          >
            <X aria-hidden="true" />
          </IconButton>
        </Show>
      </header>

      <div class="new-agent-dialog-body">
        <Show when={props.suggestions.length > 0}>
          <div class="new-agent-template-block">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class={["new-agent-template-toggle", { "is-open": templatesOpen() }]}
              aria-expanded={templatesOpen() ? "true" : "false"}
              disabled={props.submitting}
              onClick={() => setTemplatesOpen((open) => !open)}
            >
              <span class="new-agent-template-toggle-label">
                <Sparkles aria-hidden="true" />
                {t("agent.setup.fromTemplate")}
              </span>
              <ChevronRight class="new-agent-template-chevron" aria-hidden="true" />
            </Button>
            <Show when={templatesOpen()}>
              <ul class="new-agent-template-list">
                <For each={props.suggestions}>
                  {(suggestion) => (
                    <li>
                      <Button
                        type="button"
                        variant="ghost"
                        class="new-agent-template-item"
                        aria-pressed={props.value.suggestionId === suggestion.id ? "true" : "false"}
                        aria-label={t("agent.setup.suggestion.label", {
                          name: t(suggestion.nameKey),
                          description: t(suggestion.descriptionKey),
                        })}
                        disabled={Boolean(props.submitting)}
                        onClick={() => selectSuggestion(suggestion)}
                      >
                        <AgentAvatar
                          seed={suggestion.avatarSeed}
                          hue={suggestion.avatarHue}
                          motion="hover"
                          class="new-agent-template-avatar"
                        />
                        <span class="new-agent-template-copy">
                          <strong>{t(suggestion.nameKey)}</strong>
                          <small>{t(suggestion.descriptionKey)}</small>
                        </span>
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>

        <div class="new-agent-avatar-row">
          <Popover.Root
            open={avatarPickerOpen()}
            onOpenChange={setAvatarPickerOpen}
            placement="bottom-start"
            gutter={8}
          >
            <Popover.Trigger
              class="new-agent-avatar-trigger"
              aria-label={t("agentSettings.avatar.edit")}
              disabled={props.submitting}
            >
              <AgentAvatar
                seed={props.value.avatarSeed}
                hue={props.value.avatarHue}
                color={props.value.avatarColor ?? null}
                motion="idle"
                class="new-agent-avatar"
              />
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                data-kb-top-layer=""
                class="avatar-editor new-agent-avatar-popover"
                onFocusOutside={(event) => event.preventDefault()}
                onInteractOutside={(event) => {
                  const target = event.detail.originalEvent.target;
                  if (target instanceof Node && editAvatarButton?.contains(target)) event.preventDefault();
                }}
              >
                <Popover.Title class="sr-only">{t("agentSettings.avatar.editor")}</Popover.Title>
                <BloubAvatarPicker
                  seed={props.value.avatarSeed}
                  hue={props.value.avatarHue}
                  color={props.value.avatarColor ?? null}
                  disabled={Boolean(props.submitting)}
                  onSelectShape={(shape) => selectFace({ shape })}
                  onSelectExpression={(expression) => selectFace({ expression })}
                  onSelectColor={(avatarHue, avatarColor) => updateDraft({ avatarHue, avatarColor })}
                  onRandom={() => selectFace(randomFlatAvatarFace(currentFace()))}
                />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <div class="new-agent-avatar-meta">
            <span class="new-agent-avatar-label">{t("agentSettings.dialog.avatarTitle")}</span>
            <div class="new-agent-avatar-actions">
              <Button
                ref={(element) => (editAvatarButton = element)}
                variant="outline"
                type="button"
                size="xs"
                disabled={props.submitting}
                aria-expanded={avatarPickerOpen() ? "true" : "false"}
                onClick={() => setAvatarPickerOpen((open) => !open)}
              >
                {t("agentSettings.avatar.edit")}
              </Button>
              <Button
                variant="ghost"
                type="button"
                size="xs"
                disabled={props.submitting}
                onClick={() => selectFace(randomFlatAvatarFace(currentFace()))}
              >
                <Shuffle aria-hidden="true" />
                {t("agentSettings.avatar.shuffle")}
              </Button>
            </div>
          </div>
        </div>

        <div class="new-agent-fields">
          <Field label={t("agent.setup.name")} required>
            <Input
              class="new-agent-field-control"
              value={props.value.name}
              maxlength={INPUT_LIMITS.agentName}
              autocomplete="off"
              disabled={props.submitting}
              onValueChange={(name) => updateDraft({ name })}
            />
          </Field>

          <Field label={t("agent.setup.purpose")}>
            <Textarea
              class="new-agent-field-control new-agent-purpose-input"
              value={props.value.purpose}
              rows={3}
              invalid={instructionsTooLong(props.value.purpose)}
              placeholder={t("agent.setup.purposePlaceholder")}
              disabled={props.submitting}
              onValueChange={(purpose) => updateDraft({ purpose })}
            />
            <InstructionsLimit text={props.value.purpose} />
          </Field>

          <Show when={props.modelOptions}>
            {(options) => (
              <Show when={props.agentStatus}>
                {(status) => (
                  <Field label={t("agent.setup.model")}>
                    <div class="new-agent-model-field">
                      <ProviderModelPicker
                        variant="field"
                        ariaLabel={t("agent.setup.model")}
                        provider={props.value.provider}
                        value={props.value.model}
                        modelOptions={options()}
                        agentStatus={status()}
                        accountChoice={props.accountChoice === true}
                        providerAccountId={props.value.providerAccountId}
                        accountUsage={props.accountUsage}
                        runtimeStatuses={props.runtimeStatuses}
                        customProviders={props.customProviders}
                        customAgents={props.customAgents}
                        onDownloadProvider={props.onDownloadProvider}
                        onCancelProviderDownload={props.onCancelProviderDownload}
                        onConnectProvider={props.onConnectProvider}
                        onAddCustomProvider={props.onAddCustomProvider}
                        onManageProviders={props.onManageProviders}
                        disabled={Boolean(props.submitting)}
                        reasoningEffort={reasoningEffort()}
                        onReasoningEffortChange={(effort) => updateDraft({ reasoningEffort: effort })}
                        onChange={selectModel}
                      />
                    </div>
                  </Field>
                )}
              </Show>
            )}
          </Show>

          <div class="new-agent-permissions-field">
            <span class="new-agent-permissions-label">{t("agent.setup.permissions")}</span>
            <p class="new-agent-permissions-note">{t("agent.setup.permissionsDefaultNote")}</p>
          </div>
        </div>

        <Show when={props.error}>
          {(error) => (
            <p class="first-agent-error" role="alert">
              {sourceText(error())}
            </p>
          )}
        </Show>
      </div>

      <footer class="new-agent-dialog-footer">
        <Show when={props.mode === "additional" && props.onCancel}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={props.submitting}
            onClick={() => props.onCancel?.()}
          >
            {t("common.cancel")}
          </Button>
        </Show>
        <Button
          type="submit"
          variant="default"
          size="sm"
          class="first-agent-submit"
          disabled={!canSubmit()}
          loading={props.submitting}
          loadingLabel={t("agent.setup.creating")}
        >
          {t("agent.setup.create")}
        </Button>
      </footer>
    </form>
  );

  return (
    <Show
      when={props.mode === "additional"}
      fallback={
        <main class="conversation-panel first-agent-setup-panel" aria-labelledby="first-agent-setup-title">
          <section class="new-agent-dialog-surface is-inline">{formContent()}</section>
        </main>
      }
    >
      <Dialog.Root
        open
        onOpenChange={(open) => {
          if (!open && !props.submitting) props.onCancel?.();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="new-agent-dialog-overlay">
            <Dialog.Content
              as="section"
              class="new-agent-dialog-surface"
              aria-labelledby="first-agent-setup-title"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
              }}
            >
              <Dialog.Title class="sr-only">{headingTitle()}</Dialog.Title>
              {formContent()}
            </Dialog.Content>
          </Dialog.Overlay>
        </Dialog.Portal>
      </Dialog.Root>
    </Show>
  );
}
