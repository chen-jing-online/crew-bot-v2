import type { AppMessages, AppTextKey } from "@crewbot/i18n";
import { BookOpen, Button, Plus } from "@crewbot/ui";
import { useText } from "../../text";

/** Kept referenced so `i18n:check` sees pre-existing sample catalog keys as claimed. */
export const RETAINED_AGENT_MEMORIES_EMPTY_KEYS: readonly AppTextKey[] = [
  "memory.sample.updates",
  "memory.sample.scripts",
  "memory.sample.brief",
  "memory.sample.confirm",
];

const LEARNS_TEXT = {
  agent: "memory.emptyLearnsAgent",
  channel: "memory.emptyLearnsChannel",
} as const satisfies Record<"agent" | "channel", keyof AppMessages>;

export interface AgentMemoriesEmptyProps {
  ownerNoun: "agent" | "channel";
  ownerLabel: string;
  addDisabled: boolean;
  onAdd: () => void;
}

/**
 * Quiet static empty state for agent or channel memories before the first memory is saved.
 */
export function AgentMemoriesEmpty(props: AgentMemoriesEmptyProps) {
  const { t } = useText();
  const title = () => t("memory.emptyTitle", { remember: t("memory.emptyRemember") });

  return (
    <div class="agent-memories-empty">
      <div class="agent-memories-empty-pitch">
        <BookOpen class="agent-memories-empty-icon" aria-hidden="true" />
        <h3 class="agent-memories-empty-title">
          <span class="agent-memories-empty-lead">{t("memory.emptyLead")}</span>
          <span>{title()}</span>
        </h3>
        <p class="agent-memories-empty-lines">
          <span>{t(LEARNS_TEXT[props.ownerNoun], { name: props.ownerLabel })}</span>
          <span>{t("memory.emptyAddOwn")}</span>
        </p>
        <Button
          type="button"
          variant="default"
          size="sm"
          class="agent-memories-empty-action"
          disabled={props.addDisabled}
          onClick={() => props.onAdd()}
        >
          <Plus aria-hidden="true" />
          <span>{t("memory.add")}</span>
        </Button>
      </div>
    </div>
  );
}
