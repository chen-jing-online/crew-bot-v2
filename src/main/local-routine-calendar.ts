// The routines of this computer, for the in-app calendar.

import type { RoutineCalendarOwner } from "@crewbot/contracts/ipc";
import type { RoutineCalendarSource } from "@crewbot/team-client/routine-calendar";
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";

export function localRoutineCalendarSource(service: AgentService): RoutineCalendarSource<never> {
  return {
    owners: () =>
      Effect.sync(() => {
        const archived = service.channels.store.archivedIds();
        return [
          ...service.listAgents().map((agent): RoutineCalendarOwner => ({ kind: "agent", agentId: agent.id })),
          ...service.channels.store
            .ids()
            .filter((channelId) => !archived.has(channelId))
            .map((channelId): RoutineCalendarOwner => ({ kind: "channel", channelId })),
        ];
      }),
    routines: (owner) =>
      Effect.sync(() =>
        owner.kind === "agent" ? service.listRoutines(owner.agentId) : service.listChannelRoutines(owner.channelId),
      ),
    runs: (owner, routineId, limit) =>
      Effect.sync(() =>
        owner.kind === "agent"
          ? service.listRoutineRuns({ agentId: owner.agentId, routineId, limit })
          : service.listChannelRoutineRuns({ channelId: owner.channelId, routineId, limit }),
      ),
  };
}
