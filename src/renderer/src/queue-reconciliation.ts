import {
  type AgentRuntimeWorkItem,
  isQueuedAgentReply,
  type QueueDelivery,
  type QueueSnapshot,
} from "@crewbot/contracts/ipc";

/**
 * Which of an agent's queue the conversation shows, and in what order.
 *
 * Main sends the whole queue - everything waiting, everything running, and
 * everything that has finished - and the conversation shows two much smaller
 * things: what the agent is doing now, above the composer, and what is still
 * waiting behind it, in the queue panel. Deciding which is which is list
 * arithmetic over a snapshot, so it lives here rather than in the three memos
 * it used to be spread across in `ConversationView`.
 */

/**
 * What the agent is working on. Narrowed to the current turn when there is one,
 * unless nothing in the queue claims that turn - a delivery whose turn has not
 * been recorded yet is still work in progress, and hiding it would blank the
 * activity line mid-turn.
 */
export function activeQueueDeliveries(
  snapshot: QueueSnapshot | undefined,
  activeTurnId: string | null | undefined,
): QueueDelivery[] {
  const running = (snapshot?.deliveries ?? []).filter(
    (delivery) => delivery.status === "starting" || delivery.status === "running",
  );
  if (!activeTurnId) return running;
  const matching = running.filter((delivery) => delivery.turnId === activeTurnId || delivery.turnId === null);
  return matching.length > 0 ? matching : running;
}

/**
 * What is still waiting, in the order it will run: by the position main
 * assigned, and by arrival for anything main has not positioned yet.
 */
export function queuedDeliveriesInOrder(snapshot: QueueSnapshot | undefined): QueueDelivery[] {
  return [...(snapshot?.deliveries ?? [])]
    .filter((delivery) => delivery.status === "queued")
    .sort((left, right) => {
      const leftPosition = left.position ?? Number.MAX_SAFE_INTEGER;
      const rightPosition = right.position ?? Number.MAX_SAFE_INTEGER;
      return leftPosition - rightPosition || left.createdAt.localeCompare(right.createdAt);
    });
}

/**
 * The queue panel's contents: what is waiting, then anything steering the turn
 * that is running.
 *
 * Keep waiting work visible even when no turn runs, so the user can edit or cancel
 * a message that has not started. Two things drop out: a delivery already rendered
 * as a message, which the transcript is showing, and a queued delivery that
 * belongs to the running turn, which the activity line above is showing. An answer from another
 * agent goes too: the waiting block above the panel shows it with the question it answers.
 */
export function presentQueueDeliveries(input: {
  snapshot: QueueSnapshot | undefined;
  activeTurnId: string | null | undefined;
  renderedMessageIds: ReadonlySet<string>;
}): QueueDelivery[] {
  const snapshot = input.snapshot;
  if (!snapshot) return [];
  const queued = queuedDeliveriesInOrder(snapshot).filter(
    (delivery) =>
      (!input.activeTurnId || delivery.turnId !== input.activeTurnId) &&
      !input.renderedMessageIds.has(delivery.id) &&
      !isQueuedAgentReply(delivery),
  );
  const steering = snapshot.deliveries.filter(
    (delivery) =>
      delivery.status === "starting" &&
      Boolean(input.activeTurnId) &&
      delivery.turnId === input.activeTurnId &&
      !input.renderedMessageIds.has(delivery.id),
  );
  return [...queued, ...steering];
}

/**
 * The queue once a turn has finished, with the work that turn was running
 * dropped.
 *
 * Main reports the completion before it reports the queue that reflects it, so
 * without this the panel keeps offering to cancel work that has already landed
 * in the transcript. Deliveries with no recorded turn go too - a delivery main
 * has not assigned a turn to was started by the turn that just ended.
 *
 * Returns the snapshot it was given when nothing matched, so a caller can leave
 * its state untouched rather than re-render an identical queue.
 */
export function queueAfterTurnCompleted(snapshot: QueueSnapshot, turnId: string): QueueSnapshot {
  const deliveries = snapshot.deliveries.filter(
    (delivery) =>
      !(
        (delivery.status === "starting" || delivery.status === "running") &&
        (delivery.turnId === null || delivery.turnId === turnId)
      ),
  );
  return deliveries.length === snapshot.deliveries.length ? snapshot : { ...snapshot, deliveries };
}

function queueSnapshotsFromRuntimeWork(work: readonly AgentRuntimeWorkItem[]): Record<string, QueueSnapshot> {
  const queues: Record<string, QueueSnapshot> = {};
  for (const item of work) {
    const queue = queues[item.agentId] ?? { agentId: item.agentId, deliveries: [] };
    queues[item.agentId] = queue;
    queue.deliveries.push({
      id: item.id,
      messageId: item.id,
      recipientAgentId: item.agentId,
      sender: { kind: "user" },
      text: item.text,
      attachments: [],
      replyToMessageId: null,
      status: item.status,
      position: null,
      turnId: item.turnId,
      error: item.error,
      createdAt: "",
    });
  }
  return queues;
}

export function reconcileQueuesWithRuntimeWork(
  current: Record<string, QueueSnapshot>,
  work: readonly AgentRuntimeWorkItem[],
  activeTurns: ReadonlyMap<string, string>,
): Record<string, QueueSnapshot> {
  const runtime = queueSnapshotsFromRuntimeWork(work);
  const queues: Record<string, QueueSnapshot> = {};
  for (const agentId of new Set([...Object.keys(current), ...Object.keys(runtime)])) {
    const existing = current[agentId] ?? runtime[agentId];
    if (!existing) continue;
    const active = runtime[agentId]?.deliveries ?? [];
    const activeIds = new Set(active.map((delivery) => delivery.id));
    const previous = new Map(existing.deliveries.map((delivery) => [delivery.id, delivery]));
    queues[agentId] = {
      ...existing,
      deliveries: [
        ...active.map((delivery) => {
          const prior = previous.get(delivery.id);
          // A runtime work item has no sender. Keep the queue's sender, or a reload reports a
          // routine run as a user message and the sidebar mark disappears.
          if (!prior) return delivery;
          return { ...prior, status: delivery.status, turnId: delivery.turnId, error: delivery.error };
        }),
        ...existing.deliveries.filter(
          (delivery) =>
            ((delivery.status !== "starting" && delivery.status !== "running") ||
              (delivery.turnId === activeTurns.get(agentId) && !runtime[agentId])) &&
            !activeIds.has(delivery.id),
        ),
      ],
    };
  }
  return queues;
}
