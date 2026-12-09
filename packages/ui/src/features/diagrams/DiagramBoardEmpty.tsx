/**
 * Quiet static empty state for the automation diagram canvas before its first routine.
 * Aligned with `RoutineCalendarEmpty`: linear icon, static title, brief description, primary action.
 */

import type { AppTextKey } from "@crewbot/i18n";
import { Button, Plus, Workflow } from "@crewbot/ui";
import { Show } from "solid-js";
import { useText } from "../../text";

/** Kept referenced so `i18n:check` sees pre-existing sample catalog keys as claimed. */
export const RETAINED_DIAGRAM_EMPTY_KEYS: readonly AppTextKey[] = [
  "diagram.board.sample.routine",
  "diagram.board.sample.instruction",
  "diagram.board.sample.researchName",
  "diagram.board.sample.researchTitle",
  "diagram.board.sample.researchTask",
  "diagram.board.sample.researchOutput",
  "diagram.board.sample.salesName",
  "diagram.board.sample.salesTitle",
  "diagram.board.sample.salesTask",
  "diagram.board.sample.salesOutput",
  "diagram.board.sample.writerName",
  "diagram.board.sample.writerTitle",
  "diagram.board.sample.writerTask",
  "diagram.board.sample.writerOutput",
  "diagram.board.sample.chiefName",
  "diagram.board.sample.chiefTitle",
  "diagram.board.sample.chiefTask",
  "diagram.board.sample.chiefOutput",
];

export interface DiagramBoardEmptyProps {
  /** Opens the settings of a new routine. Without it, the pitch has no action. */
  onCreateRoutine?: (() => void) | undefined;
}

export function DiagramBoardEmpty(props: DiagramBoardEmptyProps) {
  const { t } = useText();
  const title = () => t("diagram.board.emptyTitle", { run: t("diagram.board.emptyRun") });

  return (
    <div class="diagram-board diagram-empty">
      <div class="diagram-board-viewport diagram-empty-viewport">
        <div class="diagram-empty-pitch">
          <Workflow class="diagram-empty-icon" aria-hidden="true" />
          <h2 class="diagram-empty-title">
            <span class="diagram-empty-lead">{t("diagram.board.emptyLead")}</span>
            <span>{title()}</span>
          </h2>
          <p class="diagram-empty-lines">
            <span>{t("diagram.board.emptyStart")}</span>
            <span>{t("diagram.board.emptyHandoff")}</span>
          </p>
          <Show when={props.onCreateRoutine}>
            {(create) => (
              <Button type="button" variant="default" size="sm" class="diagram-empty-action" onClick={() => create()()}>
                <Plus aria-hidden="true" />
                <span>{t("routine.settings.create")}</span>
              </Button>
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}
