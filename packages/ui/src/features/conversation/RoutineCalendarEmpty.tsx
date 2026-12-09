import type { CalendarDay } from "@crewbot/team-client/routine-calendar-dates";
import { Button, Calendar, DropdownMenu, Plus } from "@crewbot/ui";
import { For, Match, Show, Switch } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import type { RoutineCalendarAgent } from "./RoutineCalendar";

export interface RoutineCalendarEmptyProps {
  /** The whole weeks of the month that the calendar would show. */
  days: CalendarDay[];
  today: CalendarDay;
  agents: RoutineCalendarAgent[];
  onCreateRoutine?: ((agentId: string) => void) | undefined;
}

/**
 * Quiet G8 linear-icon empty state before the first scheduled task is created.
 */
export function RoutineCalendarEmpty(props: RoutineCalendarEmptyProps) {
  const { t } = useText();

  return (
    <div class="routine-planner-empty">
      <div class="routine-planner-empty-pitch">
        <Calendar class="routine-planner-empty-icon" aria-hidden="true" />
        <h3 class="routine-planner-empty-title">{t("routine.c6.emptyTitle")}</h3>
        <p class="routine-planner-empty-lines">{t("routine.c6.emptyDescription")}</p>
        <Show when={props.onCreateRoutine}>
          {(create) => (
            <Switch>
              <Match when={props.agents.length === 1 ? props.agents[0] : undefined}>
                {(agent) => (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    class="routine-planner-empty-action"
                    onClick={() => create()(agent().id)}
                  >
                    <Plus aria-hidden="true" />
                    <span>{t("routine.c6.createTask")}</span>
                  </Button>
                )}
              </Match>
              <Match when={props.agents.length > 1}>
                <DropdownMenu.Root placement="bottom" gutter={4}>
                  <DropdownMenu.Trigger
                    as={Button}
                    type="button"
                    variant="default"
                    size="sm"
                    class="routine-planner-empty-action"
                  >
                    <Plus aria-hidden="true" />
                    <span>{t("routine.c6.createTask")}</span>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content class="routine-planner-empty-menu">
                      <For each={props.agents} keyed={(agent) => agent.id}>
                        {(agent) => (
                          <DropdownMenu.Item
                            class="routine-planner-empty-agent"
                            onSelectAfterClose={() => create()(agent().id)}
                          >
                            <AgentAvatar agent={agent()} class="routine-planner-avatar" />
                            <span>{agent().name}</span>
                          </DropdownMenu.Item>
                        )}
                      </For>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </Match>
            </Switch>
          )}
        </Show>
      </div>
    </div>
  );
}
