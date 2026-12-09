import { Bot } from "@crewbot/ui";
import { findModelOption } from "@crewbot/ui/components/provider-accounts";
import type { AgentProfile } from "@crewbot/ui/data";
import { AgentAvatar } from "@crewbot/ui/features/agents/AgentAvatar";
import { useText } from "@crewbot/ui/text";
import { Show, useContext } from "solid-js";
import { ConversationViewScopeContext } from "./conversation-scope";

export interface HomeGreetingProps {
  /** Override agent for standalone stories or tests outside ConversationView. */
  agent?: AgentProfile | null | undefined;
  /** Override active model label for standalone stories or tests outside ConversationView. */
  modelName?: string | null | undefined;
}

function firstLine(value: string | undefined): string {
  if (!value) return "";
  for (const line of value.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

/**
 * Crew Stage home card shown above the composer on an empty conversation or unsent draft thread:
 * centered 48px agent avatar, sans-serif agent name with active model pill, and a single-line role
 * summary or ready status.
 */
export function HomeGreeting(props: HomeGreetingProps = {}) {
  const { t } = useText();
  const scope = useContext(ConversationViewScopeContext);

  const agent = (): AgentProfile | null | undefined => (props.agent !== undefined ? props.agent : scope?.props.agent);

  const modelName = (): string | null => {
    if (props.modelName !== undefined) return props.modelName?.trim() || null;
    if (!scope || !agent()) return null;
    const provider = scope.settingsProvider();
    const modelId = scope.settingsModel();
    const found = findModelOption(scope.props.modelOptions, scope.props.agentStatus.providers, provider, modelId);
    const label = found?.name?.trim() || modelId?.trim() || "";
    return label || null;
  };

  const subtitle = (): string => {
    const current = agent();
    const summary = firstLine(current?.title) || firstLine(current?.description);
    return summary || t("chat.home.readySubtitle");
  };

  return (
    <div class="home-greeting">
      <Show
        when={agent()}
        fallback={
          <div class="home-greeting-fallback-avatar" aria-hidden="true">
            <Bot />
          </div>
        }
      >
        {(current) => <AgentAvatar agent={current()} mood="idle" motion="hover" class="home-greeting-avatar" />}
      </Show>
      <div class="home-greeting-name-row">
        <h1 class="home-greeting-name" dir="auto">
          {agent()?.name ?? t("chat.home.greeting")}
        </h1>
        <Show when={agent() && modelName()}>{(name) => <span class="home-greeting-model-pill">{name()}</span>}</Show>
      </div>
      <p class="home-greeting-subtitle">{subtitle()}</p>
    </div>
  );
}
