import { computeAgentAvatarMoods } from "@crewbot/ui/features/agents/agent-avatar-mood";
import { computeSidebarAgentStates } from "@crewbot/ui/features/sidebar/sidebar-agent-states";
import { createMemo } from "solid-js";
import { useTurns } from "../../turns";
import { useConversation } from "../conversation/conversation-context";
import { attentionByAgent } from "./agent-runtime-snapshot";
import { agentThreadAttention } from "./agent-thread-attention";
import { useAgents } from "./agents-context";

/**
 * What each agent of the active server does now: its working turn, the badge state that the sidebar
 * and the agent dock show, and the face of its avatar. Both surfaces read it, so they always agree.
 */
export function createAgentActivity() {
  const { agentList } = useAgents();
  const { activeTurns, subagentTurns, queues, failedTurns, usageLimits, pendingPrompts, pendingApprovals, approvals } =
    useTurns();
  const { unreadReplies, recentReplies } = useConversation();

  /* A subagent that runs on after its turn keeps its agent at work. */
  const workingTurns = createMemo(() => {
    const turns = { ...activeTurns() };
    const subagents = subagentTurns();
    for (const agent of agentList()) {
      const subagentTurn = subagents[agent.id];
      if (subagentTurn && !turns[agent.id]) turns[agent.id] = subagentTurn;
    }
    return turns;
  });

  /* The agent conversation shows only the waits of the agent's own thread. A wait in a channel
   * thread stays out of "Needs you", because selecting the row cannot answer it. */
  const agentStates = createMemo(() =>
    computeSidebarAgentStates({
      agentIds: agentList().map((agent) => agent.id),
      activeTurns: workingTurns(),
      queues: queues(),
      unreadReplies: unreadReplies(),
      recentReplies: recentReplies(),
      ...agentThreadAttention({ agents: agentList(), pendingPrompts: pendingPrompts(), approvals: approvals() }),
      failedTurns: failedTurns(),
      usageLimits: usageLimits(),
    }),
  );

  /* The badge says what an agent is doing; the face says how it is going. `isAgentWorking` is
   * shared, and a routine mark only replaces the badge for that same agent. */
  const agentMoods = createMemo(() =>
    computeAgentAvatarMoods({
      agentIds: agentList().map((agent) => agent.id),
      activeTurns: workingTurns(),
      queues: queues(),
      failedTurns: failedTurns(),
      pendingPrompts: attentionByAgent(pendingPrompts(), agentList()),
      pendingApprovals: pendingApprovals(),
      recentReplies: recentReplies(),
    }),
  );

  return { workingTurns, agentStates, agentMoods };
}
