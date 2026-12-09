import type { KnowledgeArchitectSlotContext } from "@crewbot/ui/features/knowledge/knowledge-port";
import type { JSX } from "@solidjs/web";
import { KnowledgeArchitectContainer } from "./architect/KnowledgeArchitectContainer";

/**
 * Dedicated mount point for the bottom floating KB Architect Bar inside `KnowledgeWorkbench`.
 */
export function KnowledgeArchitectSlot(props: { context: KnowledgeArchitectSlotContext }): JSX.Element {
  return <KnowledgeArchitectContainer context={props.context} />;
}
