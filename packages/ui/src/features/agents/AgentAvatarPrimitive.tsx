import {
  type AvatarMicroMotion,
  type AvatarMood,
  avatarMoodIsBusy,
  avatarMoodPresentation,
  createWorkingGazeScript,
  type ShapeSafeStateId,
  type WorkingGazeKind,
} from "@crewbot/brand/bloub-avatar-motion";
import type { AgentStepActivity, AvatarColor, AvatarHue } from "@crewbot/contracts/ipc";
import { prefersReducedMotion } from "@crewbot/ui/utils";
import { BloubBot, type ExpressionId, POSES } from "@norbert_bodziony/bloub";
import { createEffect, createMemo, createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { useAmbientMotion } from "../../ambient-motion";
import {
  AVATAR_EXPRESSIONS,
  type AvatarMotion,
  avatarShapeRadii,
  bloubAvatarProfile,
  isBuiltinBloubShape,
  isNeoCharmShape,
  isSmoothRoundedShape,
  type SupportedAvatarSilhouetteId,
} from "../../bloub-avatar";
import type { AgentProfile } from "../../data";
import { documentFocused } from "../../document-focus";
import { documentSoftwareRendering } from "../../document-rendering";
import { NeoCharmAvatarSvg } from "./NeoCharmAvatarSvg";
import { SmoothBloubSvg } from "./SmoothBloubSvg";
import "./neo-charm-avatar.css";

// Cap avatar animation at 30fps: uncapped bloub clocks measured 30% renderer / 24% GPU
// for two visible avatars.
const AVATAR_FPS = 30;

export type AvatarTransition = "pop" | "cut";

interface FlatMood {
  state: ShapeSafeStateId;
  expression: ExpressionId | null;
  busy: boolean;
  gazeKind: WorkingGazeKind;
}

interface HoverFace {
  state: ShapeSafeStateId;
  /** `null` keeps the resting eyes: the state sets its own face. */
  expression: ExpressionId | null;
}

const HOVER_WINK: HoverFace = { state: "wink", expression: null };
const HOVER_FACES: readonly HoverFace[] = [
  HOVER_WINK,
  { state: "idle", expression: "heureux" },
  { state: "idle", expression: "surpris" },
  { state: "idle", expression: "excite" },
  { state: "idle", expression: "attentif" },
  { state: "idle", expression: "curieux" },
];

type AutonomousStateId = Exclude<ShapeSafeStateId, "notify">;

export interface AutonomousIdleAction {
  readonly state: AutonomousStateId;
  readonly expression: ExpressionId | null;
  readonly microMotion: AvatarMicroMotion;
  readonly holdMs: number;
  readonly weight: number;
}

const AUTONOMOUS_FALLBACK_ACTION: AutonomousIdleAction = {
  state: "wink",
  expression: null,
  microMotion: "signature",
  holdMs: 1_250,
  weight: 3,
};

/**
 * Shape-safe (`baseBody: true`, excluding `"notify"`) ambient idle actions played roughly every 5s:
 * signature mascot micro-motion, playful wink, curious peek, happy crescent eyes, surprised sparkle,
 * confident smile, and sleepy blink.
 */
export const IDLE_AUTONOMOUS_ACTIONS: readonly AutonomousIdleAction[] = [
  AUTONOMOUS_FALLBACK_ACTION,
  { state: "idle", expression: "heureux", microMotion: "signature", holdMs: 1_650, weight: 3 },
  { state: "idle", expression: "curieux", microMotion: "peek", holdMs: 1_600, weight: 2 },
  { state: "wide", expression: null, microMotion: "sparkle", holdMs: 1_200, weight: 2 },
  { state: "idle", expression: "surpris", microMotion: "sparkle", holdMs: 1_350, weight: 2 },
  { state: "idle", expression: "fier", microMotion: "nod", holdMs: 1_550, weight: 2 },
  { state: "idle", expression: "somnolent", microMotion: "nod", holdMs: 1_650, weight: 2 },
  { state: "idle", expression: "hilare", microMotion: "signature", holdMs: 1_500, weight: 2 },
  { state: "idle", expression: "excite", microMotion: "bounce", holdMs: 1_450, weight: 2 },
  { state: "swirl", expression: null, microMotion: "signature", holdMs: 1_350, weight: 1 },
  { state: "idle", expression: "mefiant", microMotion: "peek", holdMs: 1_500, weight: 1 },
  { state: "idle", expression: "confus", microMotion: "peek", holdMs: 1_450, weight: 1 },
];

const AUTONOMOUS_INITIAL_MIN_MS = 1_000;
const AUTONOMOUS_INITIAL_MAX_MS = 4_800;
const AUTONOMOUS_INTERVAL_MS = 5_000;
const AUTONOMOUS_JITTER_MS = 300;
const AUTONOMOUS_SETTLE_MS = 400;

const WORKING_FACE_MIN_MS = 700;
const WORKING_FACE_MAX_MS = 3200;

const ACTIVITY_MOODS: Readonly<Record<AgentStepActivity, FlatMood>> = {
  searching: { state: "idle", expression: "curieux", busy: true, gazeKind: "scan" },
  browsing: { state: "wide", expression: null, busy: true, gazeKind: "scan" },
  reading: { state: "idle", expression: "attentif", busy: true, gazeKind: "scan" },
  running: { state: "idle", expression: "excite", busy: true, gazeKind: "focus" },
  editing: { state: "idle", expression: "fier", busy: true, gazeKind: "focus" },
  delegating: { state: "wink", expression: null, busy: true, gazeKind: "steady" },
  working: { state: "idle", expression: "attentif", busy: true, gazeKind: "steady" },
  reviewing: { state: "idle", expression: "attentif", busy: true, gazeKind: "scan" },
};

const ACTIVITY_HOLD_MS = 1_400;

/** A photo has no face to move, so a busy agent's photo breathes: a slow scale of the whole circle. */
const PHOTO_BREATHE = "0.03";

// Motions that rest until pointer/focus arrives.
const STATIC_MOTIONS: ReadonlySet<AvatarMotion> = new Set(["hover", "idle"]);

const HOVER_GROUP = "[data-avatar-hover], button, a, [role='button'], [role='link'], [role='menuitem']";

export interface AgentAvatarProps {
  agent?: Pick<AgentProfile, "avatarSeed" | "avatarHue" | "avatarColor" | "avatarUrl"> | undefined;
  seed?: string | undefined;
  hue?: AvatarHue | null;
  /** The exact colour, which wins over `hue`. With `hue` set, the agent's colour is not used. */
  color?: AvatarColor | null | undefined;
  url?: string | null | undefined;
  /** `"always"` / `"hover"` allow hover playback; `"idle"` stays resting. */
  motion?: AvatarMotion;
  /** What the agent is doing: working/connecting animates and shows attentive/activity eyes. */
  mood?: AvatarMood;
  animationOffset?: number;
  shape?: SupportedAvatarSilhouetteId;
  /** The resting eyes, in place of the seed's. A mood with its own face still shows that face. */
  expression?: ExpressionId;
  /** Kept for caller compatibility; flat vector avatars swap immediately without plush morphs. */
  transition?: AvatarTransition;
  /** Eyes follow the pointer. */
  followPointer?: boolean;
  /** Plays staggered random shape-safe actions every ~5s when idle and visible. Defaults to `true`. */
  autoPlayIdle?: boolean;
  /** Cycles through working faces when busy without adding ring badges. */
  workingFaces?: boolean;
  /** What the running step of a working agent does. */
  activity?: AgentStepActivity | null | undefined;
  /** Kept for caller compatibility. */
  eyeScale?: number;
  class?: string | undefined;
  style?: Record<string, string>;
}

export function AgentAvatar(props: AgentAvatarProps) {
  const seed = () => props.seed ?? props.agent?.avatarSeed ?? "agent";
  const hue = () => (props.hue !== undefined ? props.hue : (props.agent?.avatarHue ?? null));
  const color = () =>
    props.color !== undefined || props.hue !== undefined ? (props.color ?? null) : (props.agent?.avatarColor ?? null);
  const motion = () => props.motion ?? "hover";
  const url = () => (props.url !== undefined ? props.url : (props.agent?.avatarUrl ?? null));
  const mood = (): AvatarMood => props.mood ?? "idle";
  const [imageFailed, setImageFailed] = createSignal(false);
  createEffect(
    () => url(),
    () => {
      setImageFailed(false);
    },
  );
  const className = () => `agent-avatar agent-avatar-motion-${motion()} ${props.class ?? ""}`;
  const ambientMotion = useAmbientMotion();
  const breathe = () => (avatarMoodIsBusy(mood()) && ambientMotion() ? PHOTO_BREATHE : undefined);
  const photoStyle = (): Record<string, string> => {
    const amount = breathe();
    return amount ? { ...props.style, "--agent-avatar-breathe": amount } : { ...props.style };
  };
  return (
    <Show
      when={url() && !imageFailed()}
      fallback={
        <GeneratedAvatar
          seed={seed()}
          hue={hue()}
          color={color()}
          motion={motion()}
          mood={mood()}
          animationOffset={props.animationOffset}
          shape={props.shape}
          expression={props.expression}
          followPointer={props.followPointer === true}
          autoPlayIdle={props.autoPlayIdle !== false}
          workingFaces={props.workingFaces === true}
          activity={props.activity ?? null}
          class={className()}
          style={props.style}
        />
      }
    >
      <span
        class={`${className()} agent-avatar-custom`}
        style={photoStyle()}
        data-avatar="image"
        data-mood={mood()}
        data-breathe={breathe()}
        aria-hidden="true"
      >
        <AvatarImage url={url()} onFailed={() => setImageFailed(true)} />
      </span>
    </Show>
  );
}

function AvatarImage(props: { url: string | null; onFailed: () => void }) {
  return <img src={props.url ?? ""} alt="" draggable={false} onError={() => props.onFailed()} />;
}

/**
 * Pure vector Neo-Charm & geometric BloubBot avatar with live `BotEngine` eyes.
 * Supports 30fps cap, `autoPause`, reduced-motion/software-rendering freeze, hover micro-bounce/wink,
 * Neo-Charm signature idle micro-motions, attentive working gaze, and gentle breathing.
 */
function GeneratedAvatar(props: {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  motion: AvatarMotion;
  mood: AvatarMood;
  animationOffset?: number | undefined;
  shape?: SupportedAvatarSilhouetteId | undefined;
  expression?: ExpressionId | undefined;
  followPointer: boolean;
  autoPlayIdle: boolean;
  workingFaces: boolean;
  activity: AgentStepActivity | null;
  class: string;
  style?: Record<string, string> | undefined;
}) {
  let element: HTMLSpanElement | undefined;
  const [interacting, setInteracting] = createSignal(false);
  const [prefersReduced, setPrefersReduced] = createSignal(prefersReducedMotion());
  const [pageVisible, setPageVisible] = createSignal(
    typeof document === "undefined" ? true : document.visibilityState !== "hidden",
  );
  const [inView, setInView] = createSignal(true);
  const [autonomousAction, setAutonomousAction] = createSignal<AutonomousIdleAction | null>(null);
  const [autonomousSettling, setAutonomousSettling] = createSignal(false);
  let lastAutonomousAction: AutonomousIdleAction | null = null;
  const reducedMotion = () => prefersReduced() || documentSoftwareRendering();
  const ambientMotion = useAmbientMotion();
  const cyclesFaces = () => props.workingFaces && props.mood === "working";
  const [workingFace, setWorkingFace] = createSignal<ExpressionId>(nextWorkingFace(null));

  const requestedActivity = () =>
    props.mood === "working" && !props.workingFaces && !reducedMotion() ? props.activity : null;
  const shownActivity = createHeldActivity(requestedActivity, ACTIVITY_HOLD_MS);
  const activityMood = (): FlatMood | null => {
    const activity = shownActivity();
    return activity ? ACTIVITY_MOODS[activity] : null;
  };

  const profile = createMemo(() => bloubAvatarProfile(props.seed, props.hue, props.color));
  const restingExpression = () => props.expression ?? profile().expression;
  const hovered = () =>
    interacting() &&
    !reducedMotion() &&
    props.mood === "idle" &&
    props.shape === undefined &&
    props.expression === undefined;
  const [hoverFace, setHoverFace] = createSignal<HoverFace | null>(null);

  const canAutoPlayIdle = () =>
    props.autoPlayIdle &&
    props.mood === "idle" &&
    !interacting() &&
    !reducedMotion() &&
    ambientMotion() &&
    documentFocused() &&
    pageVisible() &&
    inView();

  const flatAppearance = createMemo(() => {
    const presentation = avatarMoodPresentation(props.mood);
    const hover = hovered() ? hoverFace() : null;
    const stepMood = activityMood();
    const autonomous = props.mood === "idle" && !interacting() && !reducedMotion() ? autonomousAction() : null;
    const workingExpression = cyclesFaces()
      ? reducedMotion()
        ? "attentif"
        : workingFace()
      : (stepMood?.expression ?? null);
    const state: ShapeSafeStateId =
      hover?.state === "wink"
        ? "wink"
        : (stepMood?.state ??
          (presentation.state !== "idle" ? presentation.state : (autonomous?.state ?? presentation.state)));
    const microMotion: AvatarMicroMotion = reducedMotion()
      ? "none"
      : hover
        ? "bounce"
        : (autonomous?.microMotion ?? "none");
    return {
      shape: props.shape ?? profile().shape,
      color: profile().color,
      expression:
        workingExpression ??
        presentation.expression ??
        hover?.expression ??
        autonomous?.expression ??
        restingExpression(),
      state,
      microMotion,
    };
  });

  const flatBreathe = () => {
    const amount =
      !cyclesFaces() && ambientMotion() && !reducedMotion() ? avatarMoodPresentation(props.mood).breathe : 0;
    return amount > 0 ? String(amount) : undefined;
  };
  const spanStyle = () => {
    const amount = flatBreathe();
    return amount ? { ...props.style, "--agent-avatar-breathe": amount } : props.style;
  };
  const busy = () => avatarMoodIsBusy(props.mood) || cyclesFaces() || Boolean(activityMood()?.busy);
  const workingGaze = createMemo(() => {
    if (reducedMotion() || !ambientMotion() || props.followPointer || !busy()) return null;
    if (props.mood !== "working" && !activityMood()) return null;
    const gazeKind = activityMood()?.gazeKind ?? "steady";
    return createWorkingGazeScript(gazeKind, props.animationOffset ?? avatarAnimationPhase(props.seed));
  });
  const animated = () =>
    props.followPointer ||
    (busy() && ambientMotion()) ||
    (!STATIC_MOTIONS.has(props.motion) && documentFocused()) ||
    interacting() ||
    autonomousAction() !== null ||
    autonomousSettling();

  createEffect(
    () => (canAutoPlayIdle() ? props.seed : null),
    (activeSeed) => {
      if (activeSeed === null) {
        setAutonomousAction(null);
        setAutonomousSettling(false);
        return;
      }
      let nextTimer = 0;
      let holdTimer = 0;
      let settleTimer = 0;
      const clearTimers = () => {
        window.clearTimeout(nextTimer);
        window.clearTimeout(holdTimer);
        window.clearTimeout(settleTimer);
      };
      const schedule = (delayMs: number) => {
        nextTimer = window.setTimeout(() => {
          const action = nextAutonomousAction(lastAutonomousAction, restingExpression());
          lastAutonomousAction = action;
          setAutonomousSettling(false);
          setAutonomousAction(action);
          holdTimer = window.setTimeout(() => {
            setAutonomousAction(null);
            setAutonomousSettling(true);
            settleTimer = window.setTimeout(() => {
              setAutonomousSettling(false);
            }, AUTONOMOUS_SETTLE_MS);
            const jitter = Math.round((Math.random() * 2 - 1) * AUTONOMOUS_JITTER_MS);
            const nextDelay = Math.max(2_000, AUTONOMOUS_INTERVAL_MS + jitter - action.holdMs);
            schedule(nextDelay);
          }, action.holdMs);
        }, delayMs);
      };
      schedule(seedStaggerMs(activeSeed));
      return () => {
        clearTimers();
        setAutonomousAction(null);
        setAutonomousSettling(false);
      };
    },
  );

  createEffect(
    () => cyclesFaces() && !reducedMotion() && ambientMotion(),
    (cycling) => {
      if (!cycling) return;
      let timer = 0;
      const schedule = () => {
        timer = window.setTimeout(
          () => {
            setWorkingFace((current) => nextWorkingFace(current));
            schedule();
          },
          WORKING_FACE_MIN_MS + Math.random() * (WORKING_FACE_MAX_MS - WORKING_FACE_MIN_MS),
        );
      };
      schedule();
      return () => window.clearTimeout(timer);
    },
  );

  onSettled(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const syncReducedMotion = () => setPrefersReduced(media?.matches ?? false);
    syncReducedMotion();
    media?.addEventListener?.("change", syncReducedMotion);

    const syncPageVisible = () => setPageVisible(document.visibilityState !== "hidden");
    syncPageVisible();
    document.addEventListener("visibilitychange", syncPageVisible);

    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            const latest = entries[entries.length - 1];
            if (latest) setInView(latest.isIntersecting);
          });
    if (element) observer?.observe(element);

    const group = element?.closest<HTMLElement>(`${HOVER_GROUP}, [tabindex]`);
    const interactionTarget = group?.matches(HOVER_GROUP) ? group : element;
    const startInteraction = () => {
      if (!interacting()) setHoverFace((previous) => randomHoverFace(previous, restingExpression()));
      setInteracting(true);
    };
    const stopInteraction = () => setInteracting(false);
    const startFocusInteraction = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches(":focus-visible")) startInteraction();
    };
    const stopFocusInteraction = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !interactionTarget?.contains(event.relatedTarget)) {
        stopInteraction();
      }
    };
    interactionTarget?.addEventListener("pointerenter", startInteraction);
    interactionTarget?.addEventListener("pointerleave", stopInteraction);
    interactionTarget?.addEventListener("focusin", startFocusInteraction);
    interactionTarget?.addEventListener("focusout", stopFocusInteraction);

    return () => {
      media?.removeEventListener?.("change", syncReducedMotion);
      document.removeEventListener("visibilitychange", syncPageVisible);
      observer?.disconnect();
      interactionTarget?.removeEventListener("pointerenter", startInteraction);
      interactionTarget?.removeEventListener("pointerleave", stopInteraction);
      interactionTarget?.removeEventListener("focusin", startFocusInteraction);
      interactionTarget?.removeEventListener("focusout", stopFocusInteraction);
    };
  });

  const neoCharmShape = () => {
    const shape = flatAppearance().shape;
    return isNeoCharmShape(shape) ? shape : "daruma";
  };

  const builtinShape = () => {
    const shape = flatAppearance().shape;
    return isBuiltinBloubShape(shape) ? shape : "cercle";
  };

  const flatAvatar = () => (
    <Switch
      fallback={
        <BloubBot
          size={100}
          shape={builtinShape()}
          color={flatAppearance().color}
          expression={flatAppearance().expression}
          state={flatAppearance().state}
          paused={!animated()}
          fps={AVATAR_FPS}
          autoPause
          initialPhase={props.animationOffset ?? avatarAnimationPhase(props.seed)}
          follow={props.followPointer && autonomousAction() === null}
          gaze={workingGaze()}
          ariaLabel=""
          class="bloub-avatar-svg"
        />
      }
    >
      <Match when={isNeoCharmShape(flatAppearance().shape)}>
        <NeoCharmAvatarSvg
          size={100}
          shape={neoCharmShape()}
          color={flatAppearance().color}
          expression={flatAppearance().expression}
          state={flatAppearance().state}
          paused={!animated()}
          fps={AVATAR_FPS}
          autoPause
          initialPhase={props.animationOffset ?? avatarAnimationPhase(props.seed)}
          follow={props.followPointer && autonomousAction() === null}
          gaze={workingGaze()}
          microMotion={flatAppearance().microMotion}
          ariaLabel=""
          class="bloub-avatar-svg"
        />
      </Match>
      <Match when={isSmoothRoundedShape(flatAppearance().shape)}>
        <SmoothBloubSvg
          size={100}
          radii={avatarShapeRadii(flatAppearance().shape)}
          color={flatAppearance().color}
          expression={flatAppearance().expression}
          state={flatAppearance().state}
          paused={!animated()}
          fps={AVATAR_FPS}
          autoPause
          initialPhase={props.animationOffset ?? avatarAnimationPhase(props.seed)}
          follow={props.followPointer && autonomousAction() === null}
          gaze={workingGaze()}
          ariaLabel=""
          class="bloub-avatar-svg"
        />
      </Match>
    </Switch>
  );

  return (
    <span
      ref={element}
      class={`${props.class} agent-avatar-bloub`}
      style={spanStyle()}
      data-avatar="generated"
      data-mood={props.mood}
      data-shape={flatAppearance().shape}
      data-expression={flatAppearance().expression}
      data-avatar-state={flatAppearance().state}
      data-micro-motion={flatAppearance().microMotion !== "none" ? flatAppearance().microMotion : undefined}
      data-breathe={flatBreathe()}
      aria-hidden="true"
    >
      <Show
        when={!reducedMotion()}
        fallback={
          <Show when={flatAppearance()} keyed>
            {(frozen) =>
              isNeoCharmShape(frozen.shape) ? (
                <NeoCharmAvatarSvg
                  size={100}
                  shape={frozen.shape}
                  color={frozen.color}
                  expression={frozen.expression}
                  state={frozen.state}
                  frozenAt={POSES[frozen.state]}
                  ariaLabel=""
                  class="bloub-avatar-svg"
                />
              ) : isSmoothRoundedShape(frozen.shape) ? (
                <SmoothBloubSvg
                  size={100}
                  radii={avatarShapeRadii(frozen.shape)}
                  color={frozen.color}
                  expression={frozen.expression}
                  state={frozen.state}
                  frozenAt={POSES[frozen.state]}
                  ariaLabel=""
                  class="bloub-avatar-svg"
                />
              ) : (
                <BloubBot
                  size={100}
                  shape={frozen.shape}
                  color={frozen.color}
                  expression={frozen.expression}
                  state={frozen.state}
                  frozenAt={POSES[frozen.state]}
                  ariaLabel=""
                  class="bloub-avatar-svg"
                />
              )
            }
          </Show>
        }
      >
        {flatAvatar()}
      </Show>
    </span>
  );
}

function randomHoverFace(previous: HoverFace | null, resting: ExpressionId): HoverFace {
  const choices = HOVER_FACES.filter((face) => face !== previous && face.expression !== resting);
  return choices[Math.floor(Math.random() * choices.length)] ?? HOVER_WINK;
}

export function nextAutonomousAction(
  previous: AutonomousIdleAction | null,
  resting: ExpressionId,
  random: () => number = Math.random,
): AutonomousIdleAction {
  const candidates = IDLE_AUTONOMOUS_ACTIONS.filter(
    (action) => action !== previous && (action.expression === null || action.expression !== resting),
  );
  const pool = candidates.length > 0 ? candidates : IDLE_AUTONOMOUS_ACTIONS;
  const totalWeight = pool.reduce((sum, item) => sum + item.weight, 0);
  let cursor = random() * totalWeight;
  for (const item of pool) {
    cursor -= item.weight;
    if (cursor <= 0) return item;
  }
  return pool[pool.length - 1] ?? AUTONOMOUS_FALLBACK_ACTION;
}

/** Deterministic staggered initial delay (`1000..4800ms`) derived from `seed` so multiple bots never move in lockstep. */
export function seedStaggerMs(seed: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  const span = AUTONOMOUS_INITIAL_MAX_MS - AUTONOMOUS_INITIAL_MIN_MS;
  return AUTONOMOUS_INITIAL_MIN_MS + ((hash >>> 0) % (span + 1));
}

function nextWorkingFace(current: ExpressionId | null): ExpressionId {
  const choices = AVATAR_EXPRESSIONS.filter((face) => face !== current);
  return choices[Math.floor(Math.random() * choices.length)] ?? "attentif";
}

function createHeldActivity(value: () => AgentStepActivity | null, holdMs: number): () => AgentStepActivity | null {
  const [shown, setShown] = createSignal<AgentStepActivity | null>(null);
  let shownAt = 0;
  createEffect(value, (next) => {
    const wait = shownAt + holdMs - Date.now();
    const show = () => {
      shownAt = Date.now();
      setShown(next);
    };
    if (wait <= 0) {
      show();
      return;
    }
    const timer = window.setTimeout(show, wait);
    return () => window.clearTimeout(timer);
  });
  return shown;
}

function avatarAnimationPhase(seed: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) / 0x100000000) * 1.4;
}
