import { Button, Textarea } from "@crewbot/ui";
import { createSignal, For, Show } from "solid-js";
import { ArrowUp, ChevronLeft, Settings } from "../../icons";
import { useText } from "../../text";
import { AgentAvatar } from "./AgentAvatarPrimitive";

export type AgentDetailCardKind = "instructions" | "memories" | "files" | "skills" | "routines";

export const AGENT_DETAIL_CARD_KINDS: readonly AgentDetailCardKind[] = [
  "instructions",
  "memories",
  "files",
  "skills",
  "routines",
];

export interface AgentDetailThreadItem {
  id: string;
  title: string;
  updatedLabel: string;
  active?: boolean;
}

export interface AgentDetailCardsSummary {
  instructions?: string;
  memories?: string;
  files?: string;
  skills?: string;
  routines?: string;
}

export interface AgentDetailViewProps {
  agent: {
    id: string;
    name: string;
    title?: string | undefined;
    description?: string | undefined;
    avatarSeed?: string | undefined;
    avatarUrl?: string | null | undefined;
    working?: boolean | undefined;
  };
  threads: readonly AgentDetailThreadItem[];
  cards: AgentDetailCardsSummary;
  onBack: () => void;
  onOpenSettings: () => void;
  onStartChat: (message: string) => void | Promise<void>;
  onOpenThread: (threadId: string) => void;
  onEditCard: (card: AgentDetailCardKind) => void;
}

const CARD_DEFS: readonly {
  kind: AgentDetailCardKind;
  titleKey:
    | "agent.detail.instructionsTitle"
    | "agent.detail.memoriesTitle"
    | "agent.detail.filesTitle"
    | "agent.detail.skillsTitle"
    | "agent.detail.routinesTitle";
  emptyKey:
    | "agent.detail.instructionsEmpty"
    | "agent.detail.memoriesEmpty"
    | "agent.detail.filesEmpty"
    | "agent.detail.skillsEmpty"
    | "agent.detail.routinesEmpty";
}[] = [
  { kind: "instructions", titleKey: "agent.detail.instructionsTitle", emptyKey: "agent.detail.instructionsEmpty" },
  { kind: "memories", titleKey: "agent.detail.memoriesTitle", emptyKey: "agent.detail.memoriesEmpty" },
  { kind: "files", titleKey: "agent.detail.filesTitle", emptyKey: "agent.detail.filesEmpty" },
  { kind: "skills", titleKey: "agent.detail.skillsTitle", emptyKey: "agent.detail.skillsEmpty" },
  { kind: "routines", titleKey: "agent.detail.routinesTitle", emptyKey: "agent.detail.routinesEmpty" },
];

export function AgentDetailView(props: AgentDetailViewProps) {
  const { t } = useText();
  const [draft, setDraft] = createSignal("");
  const [sending, setSending] = createSignal(false);

  const canSend = () => draft().trim().length > 0 && !sending();

  async function submitChat(): Promise<void> {
    const text = draft().trim();
    if (!text || sending()) return;
    setSending(true);
    try {
      setDraft("");
      await props.onStartChat(text);
    } finally {
      setSending(false);
    }
  }

  return (
    <section class="agent-detail-page" aria-labelledby="agent-detail-name">
      <div class="agent-detail-container">
        <div class="agent-detail-topbar">
          <Button type="button" variant="ghost" size="sm" class="agent-detail-back" onClick={() => props.onBack()}>
            <ChevronLeft aria-hidden="true" />
            {t("agent.detail.backToAgents")}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => props.onOpenSettings()}>
            <Settings aria-hidden="true" />
            {t("agent.detail.settings")}
          </Button>
        </div>

        <div class="agent-detail-grid">
          <div class="agent-detail-primary">
            <header class="agent-detail-hero">
              <div class="agent-detail-hero-row">
                <AgentAvatar
                  seed={props.agent.avatarSeed || props.agent.id}
                  url={props.agent.avatarUrl ?? null}
                  mood={props.agent.working ? "working" : "idle"}
                  motion="hover"
                  class="agent-detail-avatar"
                />
                <h1 id="agent-detail-name" class="agent-detail-title">
                  {props.agent.name}
                </h1>
              </div>
              <Show when={props.agent.title?.trim() || props.agent.description?.trim()}>
                <p class="agent-detail-subtitle">{props.agent.title?.trim() || props.agent.description?.trim()}</p>
              </Show>
            </header>

            <form
              class="agent-detail-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void submitChat();
              }}
            >
              <Textarea
                class="agent-detail-composer-input"
                rows={2}
                value={draft()}
                aria-label={t("agent.detail.composerPlaceholder", { name: props.agent.name })}
                placeholder={t("agent.detail.composerPlaceholder", { name: props.agent.name })}
                onValueChange={setDraft}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                    event.preventDefault();
                    void submitChat();
                  }
                }}
              />
              <div class="agent-detail-composer-footer">
                <Button
                  type="submit"
                  variant="default"
                  size="icon-sm"
                  class="agent-detail-composer-send"
                  aria-label={t("agent.detail.sendMessage")}
                  disabled={!canSend()}
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
              </div>
            </form>

            <section class="agent-detail-threads" aria-labelledby="agent-detail-threads-title">
              <h2 id="agent-detail-threads-title" class="agent-detail-section-title">
                {t("agent.detail.conversationsTitle")}
              </h2>
              <Show
                when={props.threads.length > 0}
                fallback={<p class="agent-detail-threads-empty">{t("agent.detail.conversationsEmpty")}</p>}
              >
                <ul class="agent-detail-thread-list">
                  <For each={props.threads}>
                    {(thread) => (
                      <li class="agent-detail-thread-item">
                        <Button
                          type="button"
                          variant="ghost"
                          class={["agent-detail-thread-row", { "is-active": Boolean(thread.active) }]}
                          onClick={() => props.onOpenThread(thread.id)}
                        >
                          <span class="agent-detail-thread-title">{thread.title}</span>
                          <span class="agent-detail-thread-time">{thread.updatedLabel}</span>
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </section>
          </div>

          <aside class="agent-detail-secondary" aria-label={props.agent.name}>
            <For each={CARD_DEFS}>
              {(card) => {
                const summary = () => {
                  const text = props.cards[card.kind]?.trim();
                  return text && text.length > 0 ? text : t(card.emptyKey);
                };
                const hasSummary = () => Boolean(props.cards[card.kind]?.trim());
                return (
                  <section class="agent-detail-card">
                    <div class="agent-detail-card-header">
                      <h2>{t(card.titleKey)}</h2>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        class="agent-detail-card-edit"
                        onClick={() => props.onEditCard(card.kind)}
                      >
                        {t("agent.detail.edit")}
                      </Button>
                    </div>
                    <p class={["agent-detail-card-summary", { "is-empty": !hasSummary() }]}>{summary()}</p>
                  </section>
                );
              }}
            </For>
          </aside>
        </div>
      </div>
    </section>
  );
}
