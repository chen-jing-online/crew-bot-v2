import type {
  ArchitectAgentOption,
  ArchitectModelSummary,
} from "@crewbot/ui/features/knowledge/architect/architect-types";
import { KnowledgeArchitectBar } from "@crewbot/ui/features/knowledge/architect/KnowledgeArchitectBar";
import type { KnowledgeArchitectSlotContext } from "@crewbot/ui/features/knowledge/knowledge-port";
import { createMemo, Show } from "solid-js";
import { useAgents } from "../../agents/agents-context";
import { createKnowledgeArchitectCalls } from "./knowledge-architect-port";

function looksLikeLocalModel(provider: string, modelId: string): boolean {
  return /^(ollama|lmstudio|vllm|local)/iu.test(provider) || /\blocal\b/iu.test(modelId);
}

/**
 * Desktop container connecting `KnowledgeArchitectBar` to the active `KnowledgePort`,
 * workspace agents, and default model summary.
 */
export function KnowledgeArchitectContainer(props: { context: KnowledgeArchitectSlotContext }) {
  const { agentList, activeAgent, modelOptions } = useAgents();

  const calls = createMemo(() => createKnowledgeArchitectCalls(props.context.port));

  const agents = createMemo<ArchitectAgentOption[]>(() =>
    agentList().map((agent) => ({
      id: agent.id,
      name: agent.name,
    })),
  );

  const modelSummary = createMemo<ArchitectModelSummary | null>(() => {
    const options = modelOptions();
    const primary = activeAgent() ?? agentList()[0];
    if (primary) {
      const matched = options.find((opt) => opt.provider === primary.provider && opt.id === primary.model);
      const provider = String(primary.provider);
      const modelId = String(primary.model);
      const label = matched?.name || modelId || provider;
      if (label) {
        return {
          provider,
          modelId,
          label,
          isLocal: looksLikeLocalModel(provider, modelId),
        };
      }
    }
    const first = options[0];
    if (!first) return null;
    const provider = String(first.provider);
    const modelId = String(first.id);
    return {
      provider,
      modelId,
      label: first.name || modelId || provider,
      isLocal: looksLikeLocalModel(provider, modelId),
    };
  });

  return (
    <Show when={calls()}>
      {(architectCalls) => (
        <KnowledgeArchitectBar
          calls={architectCalls()}
          bases={props.context.bases()}
          selectedBase={props.context.selectedBase()}
          agents={agents()}
          modelSummary={modelSummary()}
          triggerRequest={props.context.triggerRequest()}
          onClearTriggerRequest={props.context.clearTriggerRequest}
          onRefreshBases={props.context.onRefreshBases}
          onRefreshDocuments={props.context.onRefreshDocuments}
          onSelectBase={props.context.onSelectBase}
          onHighlightDoc={props.context.onHighlightDoc}
          onOpenPreview={(docId) => props.context.onOpenPreview(docId)}
        />
      )}
    </Show>
  );
}
