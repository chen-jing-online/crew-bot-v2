import {
  Badge,
  Bell,
  BellOff,
  Button,
  Check,
  CircleCheck,
  Globe2,
  LoaderCircle,
  MessageSquareReply,
  X,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import "./phone-pocket.css";

/** Pending tool or action approval surfaced in the mobile top pocket banner. */
export interface PhonePendingApprovalItem {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly title?: string;
  readonly summary?: string;
}

/** Pending user question from an agent awaiting an answer. */
export interface PhonePendingQuestionItem {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly prompt: string;
}

/** Browser tab requesting live remote takeover on the paired phone. */
export interface PhoneBrowserTakeoverItem {
  readonly agentId: string;
  readonly agentName: string;
  readonly tabId: string;
  readonly url?: string;
}

/** Active working agent surfaced as a tap-to-select progress pill. */
export interface PhoneWorkingAgentItem {
  readonly agentId: string;
  readonly agentName: string;
  readonly stepSummary?: string;
}

/** Push notification opt-in bar state surfaced inside the pocket banner. */
export type PhonePushPromptState = "prompt" | "enabled" | "unsupported";

export interface PhoneAttentionBannerProps {
  readonly approvals?: readonly PhonePendingApprovalItem[];
  readonly questions?: readonly PhonePendingQuestionItem[];
  readonly browserTakeovers?: readonly PhoneBrowserTakeoverItem[];
  readonly workingAgents?: readonly PhoneWorkingAgentItem[];
  readonly busyApprovalIds?: ReadonlySet<string>;
  readonly onAllowApproval?: (item: PhonePendingApprovalItem) => void;
  readonly onDenyApproval?: (item: PhonePendingApprovalItem) => void;
  readonly onAnswerQuestion?: (item: PhonePendingQuestionItem) => void;
  readonly onOpenBrowserTakeover?: (item: PhoneBrowserTakeoverItem) => void;
  readonly onSelectAgent?: (agentId: string) => void;
  readonly showPushPrompt?: boolean;
  readonly pushState?: PhonePushPromptState;
  readonly onEnablePush?: () => void;
}

function safeDisplayUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    const queryIndex = trimmed.search(/[?#]/u);
    return queryIndex >= 0 ? trimmed.slice(0, queryIndex) : trimmed;
  }
}

export function PhoneAttentionBanner(props: PhoneAttentionBannerProps) {
  const { t } = useText();

  const approvals = createMemo(() => props.approvals ?? []);
  const questions = createMemo(() => props.questions ?? []);
  const browserTakeovers = createMemo(() => props.browserTakeovers ?? []);
  const workingAgents = createMemo(() => props.workingAgents ?? []);
  const pushState = createMemo<PhonePushPromptState>(() => props.pushState ?? "prompt");
  const showPushBar = createMemo(() => Boolean(props.showPushPrompt));

  const hasAttentionCounts = createMemo(
    () =>
      approvals().length > 0 || questions().length > 0 || browserTakeovers().length > 0 || workingAgents().length > 0,
  );

  const isVisible = createMemo(() => hasAttentionCounts() || showPushBar());

  const regionLabel = createMemo(() => {
    if (approvals().length > 0) {
      return t("phonePwa.attention.approvalsCount", { count: approvals().length });
    }
    if (browserTakeovers().length > 0) {
      return t("phonePwa.attention.takeoverCount", { count: browserTakeovers().length });
    }
    if (questions().length > 0) {
      return t("phonePwa.attention.questionsCount", { count: questions().length });
    }
    if (workingAgents().length > 0) {
      return t("phonePwa.attention.workingCount", { count: workingAgents().length });
    }
    return t("phonePwa.push.enablePrompt");
  });

  return (
    <Show when={isVisible()}>
      <section class="phone-pocket-banner" aria-label={regionLabel()}>
        <Show when={hasAttentionCounts()}>
          <div class="phone-pocket-summary">
            <Show when={approvals().length > 0}>
              <Badge variant="warning-light" class="phone-pocket-count-chip">
                {t("phonePwa.attention.approvalsCount", { count: approvals().length })}
              </Badge>
            </Show>
            <Show when={questions().length > 0}>
              <Badge variant="info-light" class="phone-pocket-count-chip">
                {t("phonePwa.attention.questionsCount", { count: questions().length })}
              </Badge>
            </Show>
            <Show when={browserTakeovers().length > 0}>
              <Badge variant="info-outline" class="phone-pocket-count-chip">
                {t("phonePwa.attention.takeoverCount", { count: browserTakeovers().length })}
              </Badge>
            </Show>
            <Show when={workingAgents().length > 0}>
              <Badge variant="secondary" class="phone-pocket-count-chip">
                {t("phonePwa.attention.workingCount", { count: workingAgents().length })}
              </Badge>
            </Show>
          </div>
        </Show>

        <Show when={approvals().length > 0 || questions().length > 0 || browserTakeovers().length > 0}>
          <div class="phone-pocket-list">
            <For each={approvals()}>
              {(item) => {
                const isBusy = () => Boolean(props.busyApprovalIds?.has(item.id));
                const detail = () => item.title ?? item.summary ?? "";
                return (
                  <div class="phone-pocket-card" data-kind="approval">
                    <div class="phone-pocket-card-main">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        class="phone-pocket-agent-btn"
                        onClick={() => props.onSelectAgent?.(item.agentId)}
                      >
                        {item.agentName}
                      </Button>
                      <Show when={detail()}>
                        <p class="phone-pocket-card-text">{detail()}</p>
                      </Show>
                    </div>
                    <div class="phone-pocket-card-actions">
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        class="phone-pocket-action-btn"
                        disabled={isBusy()}
                        onClick={() => props.onAllowApproval?.(item)}
                      >
                        <Check aria-hidden="true" />
                        <span>{t("phonePwa.attention.allow")}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="destructive-ghost"
                        size="sm"
                        class="phone-pocket-action-btn"
                        disabled={isBusy()}
                        onClick={() => props.onDenyApproval?.(item)}
                      >
                        <X aria-hidden="true" />
                        <span>{t("phonePwa.attention.deny")}</span>
                      </Button>
                    </div>
                  </div>
                );
              }}
            </For>

            <For each={browserTakeovers()}>
              {(item) => {
                const cleanUrl = () => safeDisplayUrl(item.url);
                return (
                  <div class="phone-pocket-card" data-kind="takeover">
                    <div class="phone-pocket-card-main">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        class="phone-pocket-agent-btn"
                        onClick={() => props.onSelectAgent?.(item.agentId)}
                      >
                        {item.agentName}
                      </Button>
                      <Show when={cleanUrl()}>
                        {(displayUrl) => <p class="phone-pocket-card-text">{displayUrl()}</p>}
                      </Show>
                    </div>
                    <div class="phone-pocket-card-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        class="phone-pocket-action-btn"
                        onClick={() => props.onOpenBrowserTakeover?.(item)}
                      >
                        <Globe2 aria-hidden="true" />
                        <span>{t("phonePwa.attention.openBrowser")}</span>
                      </Button>
                    </div>
                  </div>
                );
              }}
            </For>

            <For each={questions()}>
              {(item) => (
                <div class="phone-pocket-card" data-kind="question">
                  <div class="phone-pocket-card-main">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      class="phone-pocket-agent-btn"
                      onClick={() => props.onSelectAgent?.(item.agentId)}
                    >
                      {item.agentName}
                    </Button>
                    <p class="phone-pocket-card-text">{item.prompt}</p>
                  </div>
                  <div class="phone-pocket-card-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      class="phone-pocket-action-btn"
                      onClick={() => props.onAnswerQuestion?.(item)}
                    >
                      <MessageSquareReply aria-hidden="true" />
                      <span>{t("phonePwa.attention.answerQuestion")}</span>
                    </Button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={workingAgents().length > 0}>
          <div class="phone-pocket-working-strip">
            <For each={workingAgents()}>
              {(agent) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="phone-pocket-working-pill"
                  onClick={() => props.onSelectAgent?.(agent.agentId)}
                >
                  <LoaderCircle class="phone-pocket-working-spin" aria-hidden="true" />
                  <span class="phone-pocket-working-name">{agent.agentName}</span>
                  <Show when={agent.stepSummary}>
                    {(step) => <span class="phone-pocket-working-step">{step()}</span>}
                  </Show>
                </Button>
              )}
            </For>
          </div>
        </Show>

        <Show when={showPushBar()}>
          <div class="phone-pocket-push-bar">
            <Switch>
              <Match when={pushState() === "enabled"}>
                <div class="phone-pocket-push-copy">
                  <CircleCheck aria-hidden="true" />
                  <span>{t("phonePwa.push.enabled")}</span>
                </div>
              </Match>
              <Match when={pushState() === "unsupported"}>
                <div class="phone-pocket-push-copy">
                  <BellOff aria-hidden="true" />
                  <span>{t("phonePwa.push.unsupported")}</span>
                </div>
              </Match>
              <Match when={pushState() === "prompt"}>
                <div class="phone-pocket-push-copy">
                  <Bell aria-hidden="true" />
                  <span>{t("phonePwa.push.enablePrompt")}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="phone-pocket-action-btn"
                  onClick={() => props.onEnablePush?.()}
                >
                  {t("phonePwa.push.enableAction")}
                </Button>
              </Match>
            </Switch>
          </div>
        </Show>
      </section>
    </Show>
  );
}
