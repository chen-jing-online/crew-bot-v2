import type { ConversationMemoryChange } from "@crewbot/contracts/ipc";
import { countConversationMemoryChanges } from "@crewbot/contracts/ipc";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { Button } from "../../button";
import { Brain, ChevronRight, LoaderCircle, Puzzle, Sparkles, TriangleAlert } from "../../icons";
import { type TextValue, useText } from "../../text";
import { prefersReducedMotion } from "../../utils";
import { useDuration } from "./Subagents";
import { type TraceKeyboard, type TraceSpan, TraceWaterfallDialog } from "./TraceWaterfall";

/**
 * One step of an agent's turn: a thought, a progress line of the host, or a memory change that the
 * turn committed. `memory-summary` is the count that a host without the changes sends instead.
 * The text of `progress` and `memory-summary` is the host's English source text. The `error` of a
 * `progress` step is the output of a failed tool step, which the line can open.
 */
export type AgentStep =
  | { id: string; kind: "thinking"; text: string }
  | { id: string; kind: "progress"; text: string; error?: string | undefined }
  | { id: string; kind: "memory"; change: ConversationMemoryChange }
  | { id: string; kind: "memory-summary"; text: string };

/** How tall the list grows before it scrolls, and before a live list glides to its newest step. */
const STEPS_MAX_HEIGHT = 220;

const MEMORY_ACTION_LABEL = {
  saved: "chat.steps.saved",
  updated: "chat.steps.updated",
  forgotten: "chat.steps.forgotten",
  notChanged: "chat.steps.notChanged",
} as const;

/**
 * The steps of a turn, in order. While the turn runs, `live` marks the newest step and the list
 * glides so that step stays at the bottom edge; after the turn the list scrolls.
 */
export function AgentStepList(props: {
  steps: readonly AgentStep[];
  live: boolean;
  id?: string;
  /** The step to scroll to and light up, such as the one that the user picked in the trace. */
  focus?: { id: string } | null | undefined;
}) {
  const { t } = useText();
  const [contentHeight, setContentHeight] = createSignal(0);
  let content: HTMLOListElement | undefined;
  onSettled(() => {
    const element = content;
    if (!element) return;
    const observer = new ResizeObserver(() => setContentHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  });
  createEffect(
    () => props.focus,
    (focus) => {
      if (!focus) return;
      const step = content?.querySelector(`[data-step-id="${CSS.escape(focus.id)}"]`);
      step?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    },
  );
  const capped = () => contentHeight() > STEPS_MAX_HEIGHT;
  const scrolls = () => !props.live && capped();
  const offset = () => (props.live && capped() ? STEPS_MAX_HEIGHT - contentHeight() : 0);
  return (
    <section
      id={props.id}
      class="agent-steps-viewport"
      aria-label={t("chat.steps.list")}
      data-capped={capped() ? "" : undefined}
      data-scrolls={scrolls() ? "" : undefined}
      // A list that scrolls needs a keyboard stop of its own.
      tabindex={scrolls() ? 0 : undefined}
    >
      <ol ref={content} class="agent-steps-list" style={{ transform: `translateY(${offset()}px)` }}>
        <For each={props.steps} keyed={(step) => step.id}>
          {(step, index) => (
            <li
              class="agent-step"
              data-kind={step().kind}
              data-step-id={step().id}
              data-focused={props.focus?.id === step().id ? "" : undefined}
            >
              <StepIcon kind={step().kind} running={props.live && index() === props.steps.length - 1} />
              <StepBody step={step()} newest={props.live && index() === props.steps.length - 1} />
            </li>
          )}
        </For>
      </ol>
    </section>
  );
}

function StepBody(props: { step: AgentStep; newest: boolean }) {
  const text = useText();
  // Each change to the list makes new step objects. The failed line stays mounted while its step has
  // an error, so an open error does not close when the next step arrives.
  const failure = () => (props.step.kind === "progress" && props.step.error ? props.step : undefined);
  return (
    <Show when={failure()} fallback={stepBody(props.step, props.newest, text)}>
      {(step) => <FailedStep text={text.sourceText(step().text)} error={step().error} newest={props.newest} />}
    </Show>
  );
}

function stepBody(step: AgentStep, newest: boolean, text: TextValue): JSX.Element {
  if (step.kind === "memory") {
    const change = step.change;
    return (
      <span class="agent-step-memory" data-action={change.action}>
        <span class="agent-step-memory-action">{text.t(MEMORY_ACTION_LABEL[change.action])}</span>
        <Show when={change.previousText}>
          {(previous) => (
            <s class="agent-step-memory-previous" dir="auto">
              {previous()}
            </s>
          )}
        </Show>
        {change.action === "forgotten" ? <s dir="auto">{change.text}</s> : <span dir="auto">{change.text}</span>}
      </span>
    );
  }
  if (step.kind === "thinking") {
    // The agent's own words take their direction from their letters; a progress line is interface text.
    return (
      <span class={["agent-step-text", { "agent-activity-label": newest }]} dir="auto">
        {step.text}
      </span>
    );
  }
  return <span class={["agent-step-text", { "agent-activity-label": newest }]}>{text.sourceText(step.text)}</span>;
}

/** The line of a failed tool step, with a closed toggle that shows its error. */
function FailedStep(props: { text: string; error: string | undefined; newest: boolean }) {
  const { t } = useText();
  const outputId = createUniqueId();
  const [open, setOpen] = createSignal(false);
  const expanded = () => (open() ? "true" : "false");
  const controls = () => (open() ? outputId : undefined);
  const label = () => t(open() ? "chat.steps.hideError" : "chat.steps.showError");
  return (
    <div class="agent-step-failed">
      <span class={["agent-step-text", { "agent-activity-label": props.newest }]}>{props.text}</span>
      <Button
        type="button"
        variant="ghost"
        class="agent-step-error-toggle"
        aria-expanded={expanded()}
        aria-controls={controls()}
        onClick={() => setOpen(!open())}
      >
        <ChevronRight class="agent-steps-chevron" aria-hidden="true" />
        {label()}
      </Button>
      <Show when={open()}>
        <pre id={outputId} class="agent-step-error" dir="auto">
          {props.error}
        </pre>
      </Show>
    </div>
  );
}

function StepIcon(props: { kind: AgentStep["kind"]; running?: boolean }) {
  return (
    <>
      {props.running && props.kind === "progress" ? (
        <LoaderCircle class="agent-step-icon agent-step-spinner" aria-hidden="true" />
      ) : props.kind === "thinking" ? (
        <Sparkles class="agent-step-icon" aria-hidden="true" />
      ) : props.kind === "progress" ? (
        <Puzzle class="agent-step-icon" aria-hidden="true" />
      ) : (
        <Brain class="agent-step-icon" aria-hidden="true" />
      )}
    </>
  );
}

/** The one-line summary of a finished turn's steps: "9 steps · Memory: 2 saved and 1 forgotten". */
function stepsSummary(steps: readonly AgentStep[], text: TextValue): string {
  const work = steps.filter((step) => step.kind === "thinking" || step.kind === "progress").length;
  const changes = steps.flatMap((step) => (step.kind === "memory" ? [step.change] : []));
  const counts = countConversationMemoryChanges(changes);
  const memory = text.format.list(
    [
      counts.saved ? text.t("chat.steps.memorySaved", { count: counts.saved }) : null,
      counts.updated ? text.t("chat.steps.memoryUpdated", { count: counts.updated }) : null,
      counts.forgotten ? text.t("chat.steps.memoryForgotten", { count: counts.forgotten }) : null,
      counts.notChanged ? text.t("chat.steps.memoryNotChanged", { count: counts.notChanged }) : null,
    ].filter((part): part is string => part !== null),
  );
  const fallback = steps.find((step) => step.kind === "memory-summary");
  return [
    work > 0 ? text.t("chat.steps.count", { count: work }) : null,
    changes.length > 0 ? text.t("chat.steps.memory", { changes: memory }) : null,
    fallback?.kind === "memory-summary" ? text.sourceText(fallback.text) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

/** The trace of a turn, which its steps row opens in a dialog. */
export interface AgentStepsTrace {
  /** Read only while the dialog is open. */
  spans: () => readonly TraceSpan[];
  keyboard: TraceKeyboard;
  /** The spans that are not steps of the list but that the chat can show, such as subagents. */
  canSelectSpan?: (id: string) => boolean;
  onSelectSpan?: (id: string) => void;
}

/** The facts of a finished turn that its steps row shows. */
export interface AgentStepsFacts {
  durationMs: number;
  /** Duration of reasoning/thinking steps in milliseconds, when known. */
  thinkingDurationMs?: number | undefined;
  /** The steps and subagents that failed. */
  failed: number;
}

function FailedStepsCount(props: { failed: number }) {
  const text = useText();
  return (
    <span class="agent-steps-failed">
      <TriangleAlert class="agent-steps-failed-icon" aria-hidden="true" />
      <span>{text.t("chat.steps.failed", { count: props.failed })}</span>
    </span>
  );
}

function ThinkingStepList(props: {
  id: string;
  steps: readonly AgentStep[];
  focus?: { id: string } | null | undefined;
}) {
  const text = useText();
  let list: HTMLOListElement | undefined;
  createEffect(
    () => props.focus,
    (focus) => {
      if (!focus) return;
      const item = list?.querySelector(`[data-step-id="${CSS.escape(focus.id)}"]`);
      item?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    },
  );
  return (
    <section
      id={props.id}
      class="agent-steps-viewport agent-thinking-viewport"
      aria-label={text.t("chat.steps.thought")}
    >
      <ol ref={list} class="agent-thinking-list">
        <For each={props.steps} keyed={(step) => step.id}>
          {(step) => {
            const current = step();
            return (
              <li
                class="agent-thinking-item"
                data-step-id={current.id}
                data-focused={props.focus?.id === current.id ? "" : undefined}
                dir="auto"
              >
                {current.kind === "thinking" ? current.text : text.sourceText(stepTextValue(current))}
              </li>
            );
          }}
        </For>
      </ol>
    </section>
  );
}

function stepTextValue(step: AgentStep): string {
  return step.kind === "memory" ? step.change.text : step.text;
}

/**
 * The steps of a finished turn, above its answer: closed summary rows ("Thought for X s >" and tool
 * steps "N steps · X s >") that expand inline, or a single row that opens the trace in channels.
 */
export function AgentStepsDisclosure(props: {
  steps: readonly AgentStep[];
  defaultOpen: boolean;
  trace?: AgentStepsTrace | undefined;
  facts?: AgentStepsFacts | undefined;
  /**
   * False when the row opens only the trace, never the list. A channel answer shows its steps
   * in the trace, so its row stays one line. Give a trace with it.
   */
  list?: boolean | undefined;
}) {
  const text = useText();
  const duration = useDuration();
  /** Whole seconds, rounded as the trace rounds the turn, so that the row and the trace agree. */
  const turnTime = (ms: number) => duration(Math.round(ms / 1_000) * 1_000);
  const thinkingPanelId = createUniqueId();
  const panelId = createUniqueId();
  const [thinkingChoice, setThinkingChoice] = createSignal<boolean>();
  const [choice, setChoice] = createSignal<boolean>();
  // The time the trace opened: a finished turn does not move, so its "now" stays at that time.
  const [traceOpenedAt, setTraceOpenedAt] = createSignal<number | null>(null);
  // A long chat has a row for each turn, so a row builds its trace dialog when it first opens.
  const [traceUsed, setTraceUsed] = createSignal(false);
  const thinkingSteps = createMemo(() => props.steps.filter((step) => step.kind === "thinking"));
  const toolSteps = createMemo(() => props.steps.filter((step) => step.kind !== "thinking"));
  const thinkingOpen = () => props.list !== false && (thinkingChoice() ?? props.defaultOpen);
  const open = () => props.list !== false && (choice() ?? props.defaultOpen);
  // The step that the user picked in the trace. A new object each time scrolls to it again.
  const [focus, setFocus] = createSignal<{ id: string } | null>(null);
  const isStep = (id: string) => props.steps.some((step) => step.id === id);
  const canSelectSpan = (id: string) =>
    (props.list !== false && isStep(id)) || (props.trace?.canSelectSpan?.(id) ?? false);
  /** Closes the trace and shows the step in the matching list, or lets the chat show it. */
  const selectSpan = (id: string) => {
    setTraceOpenedAt(null);
    if (!isStep(id)) {
      props.trace?.onSelectSpan?.(id);
      return;
    }
    const target = props.steps.find((step) => step.id === id);
    if (target?.kind === "thinking") setThinkingChoice(true);
    else setChoice(true);
    setFocus({ id });
  };
  /** When `list` is false (channel inline), clicking opens the trace directly; otherwise toggles inline steps. */
  const opensTrace = () => props.trace !== undefined && props.list === false;
  const openTraceDialog = () => {
    setTraceUsed(true);
    setTraceOpenedAt(Date.now());
  };
  const thinkingExpanded = () => (thinkingOpen() ? "true" : "false");
  const expanded = () => {
    if (opensTrace()) return undefined;
    return open() ? "true" : "false";
  };
  const thinkingControls = () => (thinkingOpen() ? thinkingPanelId : undefined);
  const controls = () => {
    if (!open()) return undefined;
    return panelId;
  };
  const popup = () => {
    if (opensTrace()) return "dialog";
    return undefined;
  };
  const activateThinking = () => {
    setFocus(null);
    setThinkingChoice(!thinkingOpen());
  };
  const activate = () => {
    if (opensTrace()) {
      openTraceDialog();
      return;
    }
    setFocus(null);
    setChoice(!open());
  };
  const thinkingLabel = () => {
    const ms = props.facts?.thinkingDurationMs;
    if (typeof ms === "number" && ms > 0) {
      return text.t("chat.steps.thoughtFor", { duration: turnTime(Math.max(1_000, ms)) });
    }
    return text.t("chat.steps.thought");
  };
  const viewDetailsButton = () => (
    <Show when={props.trace}>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        class="agent-steps-details"
        aria-haspopup="dialog"
        onClick={openTraceDialog}
      >
        <span>{text.t("chat.steps.viewDetails")}</span>
        <ChevronRight class="agent-steps-chevron" aria-hidden="true" />
      </Button>
    </Show>
  );
  const traceDialog = () => (
    <Show when={traceUsed() && props.trace}>
      {(trace) => {
        // The waterfall reads its spans many times for each change; this builds them once.
        const spans = createMemo(() => trace().spans());
        return (
          <TraceWaterfallDialog
            open={traceOpenedAt() !== null}
            onOpenChange={(next) => {
              if (!next) setTraceOpenedAt(null);
            }}
            spans={spans()}
            now={traceOpenedAt() ?? 0}
            keyboard={trace().keyboard}
            canSelectSpan={canSelectSpan}
            onSelectSpan={selectSpan}
          />
        );
      }}
    </Show>
  );
  return (
    <Show
      when={props.list !== false}
      fallback={
        <div class="agent-steps">
          <Button
            type="button"
            variant="ghost"
            class="agent-steps-header"
            aria-expanded={expanded()}
            aria-controls={controls()}
            aria-haspopup={popup()}
            onClick={activate}
          >
            <span class="agent-steps-summary">{stepsSummary(props.steps, text)}</span>
            <Show when={props.facts}>
              {(facts) => (
                <>
                  <Show when={facts().failed > 0}>
                    <FailedStepsCount failed={facts().failed} />
                  </Show>
                  <span class="agent-steps-duration">{turnTime(facts().durationMs)}</span>
                </>
              )}
            </Show>
            <ChevronRight class="agent-steps-chevron" aria-hidden="true" />
          </Button>
          {traceDialog()}
        </div>
      }
    >
      <div class="agent-steps-stack">
        <Show when={thinkingSteps().length > 0}>
          <div class="agent-steps" data-open={thinkingOpen() ? "" : undefined}>
            <Button
              type="button"
              variant="ghost"
              class="agent-steps-header agent-thinking-header"
              aria-expanded={thinkingExpanded()}
              aria-controls={thinkingControls()}
              onClick={activateThinking}
            >
              <span class="agent-steps-summary">{thinkingLabel()}</span>
              <Show when={toolSteps().length === 0 ? props.facts : undefined}>
                {(facts) => (
                  <Show when={facts().failed > 0}>
                    <FailedStepsCount failed={facts().failed} />
                  </Show>
                )}
              </Show>
              <ChevronRight class="agent-steps-chevron" aria-hidden="true" />
            </Button>
            <Show when={thinkingOpen()}>
              <div class="agent-steps-panel">
                <ThinkingStepList id={thinkingPanelId} steps={thinkingSteps()} focus={focus()} />
                <Show when={toolSteps().length === 0}>{viewDetailsButton()}</Show>
              </div>
            </Show>
          </div>
        </Show>
        <Show when={toolSteps().length > 0}>
          <div class="agent-steps" data-open={open() ? "" : undefined}>
            <Button
              type="button"
              variant="ghost"
              class="agent-steps-header"
              aria-expanded={expanded()}
              aria-controls={controls()}
              onClick={activate}
            >
              <span class="agent-steps-summary">{stepsSummary(toolSteps(), text)}</span>
              <Show when={props.facts}>
                {(facts) => (
                  <>
                    <Show when={facts().failed > 0}>
                      <FailedStepsCount failed={facts().failed} />
                    </Show>
                    <span class="agent-steps-duration">{turnTime(facts().durationMs)}</span>
                  </>
                )}
              </Show>
              <ChevronRight class="agent-steps-chevron" aria-hidden="true" />
            </Button>
            {/* A long chat has a row for each turn, so a closed row builds no list. */}
            <Show when={open()}>
              <div class="agent-steps-panel">
                <AgentStepList id={panelId} steps={toolSteps()} live={false} focus={focus()} />
                {viewDetailsButton()}
              </div>
            </Show>
          </div>
        </Show>
        {traceDialog()}
      </div>
    </Show>
  );
}
