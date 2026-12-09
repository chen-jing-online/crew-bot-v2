import {
  type NeoCharmAccentElement,
  type NeoCharmSilhouetteId,
  neoCharmAvatarSpec,
  neoCharmToneColor,
} from "@crewbot/brand/bloub-avatar";
import type { AvatarMicroMotion } from "@crewbot/brand/bloub-avatar-motion";
import {
  BotEngine,
  type BotExpression,
  type BotFrame,
  COLOR_BY_ID,
  DEMI_VIEWBOX,
  EXPRESSION_BY_ID,
  type ExpressionId,
  type GazeScript,
  lookTarget,
  mixHex,
  POSES,
  RAYON,
  STATE_BY_ID,
  type StateId,
  TOUR_TIME,
  TURN_TIME,
} from "@norbert_bodziony/bloub";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { cx } from "../../utils";
import "./neo-charm-avatar.css";

type BotDot = BotFrame["dots"][number];

const VIEWBOX_SIZE = DEMI_VIEWBOX * 2;
const DEFAULT_SIZE = 100;
const DEFAULT_INK = "#0a0a0c";
const DEFAULT_PAPER = "#f9f9f9";
const NOTIF_BADGE_HEX = "#2496e8";
const MASK_WHITE = "#ffffff";
const MASK_BLACK = "#000000";
const GAZE_STEP = 1 / 60;

export interface NeoCharmAvatarSvgProps {
  shape: NeoCharmSilhouetteId;
  size?: number | undefined;
  color?: string | undefined;
  expression?: ExpressionId | BotExpression | undefined;
  paper?: string | undefined;
  state?: StateId | undefined;
  paused?: boolean | undefined;
  fps?: number | undefined;
  autoPause?: boolean | undefined;
  initialPhase?: number | undefined;
  follow?: boolean | undefined;
  gaze?: GazeScript | null | undefined;
  frozenAt?: number | undefined;
  microMotion?: AvatarMicroMotion | undefined;
  ariaLabel?: string | undefined;
  class?: string | undefined;
  style?: JSX.CSSProperties | string | undefined;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function clampRange(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function easeOutQuint(value: number): number {
  return 1 - (1 - value) ** 5;
}

function resolveInk(raw: string | undefined): string {
  const color = raw ?? "encre";
  const palette = COLOR_BY_ID.get(color)?.hex;
  if (palette) return palette;
  return /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_INK;
}

function resolveExpression(raw: ExpressionId | BotExpression | undefined): BotExpression | null {
  if (!raw) return EXPRESSION_BY_ID.get("neutre") ?? null;
  if (typeof raw === "string") return EXPRESSION_BY_ID.get(raw) ?? null;
  return raw;
}

/**
 * Pure vector SVG renderer for the 8 original "Neo-Charm · 极简东方吉物" mascots.
 * Uses `@norbert_bodziony/bloub`'s `BotEngine` directly for blink physics, pointer gaze,
 * working gaze scripts, and all 16 eye expressions masked cleanly onto each charm's calibrated
 * face anchor, with 30fps throttling and off-screen `IntersectionObserver` pause.
 */
export function NeoCharmAvatarSvg(props: NeoCharmAvatarSvgProps) {
  const size = () => props.size ?? DEFAULT_SIZE;
  const state = (): StateId => props.state ?? "idle";
  const paper = () => props.paper ?? DEFAULT_PAPER;
  const autoPause = () => props.autoPause ?? true;
  const ariaLabel = () => props.ariaLabel ?? "";
  const spec = createMemo(() => neoCharmAvatarSpec(props.shape));
  const ink = createMemo(() => resolveInk(props.color));
  const expression = createMemo(() => resolveExpression(props.expression));
  const faceTransform = createMemo(() => {
    const anchor = spec().faceAnchor;
    return `translate(${anchor.x} ${anchor.y}) scale(${anchor.scale})`;
  });

  const initialClock = untrack(() => (props.frozenAt !== undefined ? props.frozenAt : (props.initialPhase ?? 0)));
  const engine = untrack(() => {
    const instance = new BotEngine(RAYON, state(), null, expression());
    if (props.initialPhase !== undefined && props.frozenAt === undefined) {
      instance.reset(state(), initialClock);
    }
    return instance;
  });

  const sampleTime = (clock: number): BotFrame => engine.sample(clock);
  const [frame, setFrame] = createSignal<BotFrame>(sampleTime(initialClock), { equals: false });

  const uid = createUniqueId();
  const maskId = `neo-charm-mask-${uid}`;
  let svgElement: SVGSVGElement | undefined;

  let clock = initialClock;
  let lastNow = 0;
  let lastDraw = -Infinity;
  let timerId = 0;
  let waitingTimeout = false;
  let holdUntil = -Infinity;
  const [settling, setSettling] = createSignal(true);

  let pointerPos: { x: number; y: number } | null = null;
  let following = false;
  let followStart = 0;
  let gazeStart = 0;
  let gazeActive = false;

  const [inView, setInView] = createSignal(true);
  const [visible, setVisible] = createSignal(true);
  const [mounted, setMounted] = createSignal(false);

  function hold(seconds: number): void {
    holdUntil = Math.max(holdUntil, clock + seconds);
    setSettling(true);
  }

  function redraw(at: number): void {
    setFrame(sampleTime(at));
  }

  function syncFrozen(): void {
    const frozen = props.frozenAt;
    if (frozen !== undefined) {
      redraw(frozen);
    }
  }

  function onPointerMove(event: PointerEvent): void {
    if (event.pointerType === "touch") return;
    pointerPos = { x: event.clientX, y: event.clientY };
  }

  function onPointerLeave(): void {
    pointerPos = null;
  }

  function releaseFollow(): void {
    if (!following) return;
    following = false;
    engine.setLook(null, clock, TURN_TIME);
    hold(TURN_TIME);
  }

  function detachPointerListeners(): void {
    if (typeof window === "undefined") return;
    window.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerleave", onPointerLeave);
  }

  function updateFollow(): void {
    if (!STATE_BY_ID.get(state())?.baseFace) {
      releaseFollow();
      return;
    }
    const box = svgElement?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return;
    if (!following) followStart = clock;
    const halfWidth = Math.max(1, window.innerWidth / 2);
    const halfHeight = Math.max(1, window.innerHeight / 2);
    engine.setLook(
      lookTarget({
        nx: pointerPos ? clampRange((pointerPos.x - (box.left + box.width / 2)) / halfWidth, -1, 1) : 0,
        ny: pointerPos ? clampRange((pointerPos.y - (box.top + box.height / 2)) / halfHeight, -1, 1) : 0,
        tour: easeOutQuint(clamp01((clock - followStart) / TURN_TIME)),
        pointer: pointerPos !== null,
      }),
      clock,
    );
    following = true;
  }

  function scheduleNext(step: FrameRequestCallback): void {
    const fps = props.fps;
    const minInterval = fps && fps > 0 ? 1 / fps : 0;
    const remaining = clock - lastDraw < minInterval ? minInterval - (clock - lastDraw) : minInterval;
    if (minInterval > 0 && remaining > 0.012) {
      waitingTimeout = true;
      timerId = window.setTimeout(
        () => {
          waitingTimeout = false;
          timerId = window.requestAnimationFrame(step);
        },
        (remaining - 0.008) * 1000,
      );
    } else {
      waitingTimeout = false;
      timerId = window.requestAnimationFrame(step);
    }
  }

  const tick: FrameRequestCallback = (now) => {
    const dt = lastNow ? Math.min((now - lastNow) / 1000, 0.064) : 0;
    lastNow = now;
    clock += dt;
    scheduleNext(tick);

    const fps = props.fps;
    const minInterval = fps && fps > 0 ? 1 / fps : 0;
    if (clock - lastDraw < minInterval) return;
    lastDraw = clock;

    if (props.follow) {
      updateFollow();
    } else if (props.gaze) {
      engine.setLook(props.gaze(clock - gazeStart), clock, GAZE_STEP);
    }

    redraw(clock);

    if (props.paused && !props.follow && clock >= holdUntil && engine.quiet(clock)) {
      setSettling(false);
    }
  };

  function startLoop(): void {
    if (timerId || typeof requestAnimationFrame === "undefined") return;
    lastNow = 0;
    waitingTimeout = false;
    timerId = window.requestAnimationFrame(tick);
  }

  function stopLoop(): void {
    if (!timerId) return;
    if (waitingTimeout) {
      window.clearTimeout(timerId);
    } else if (typeof cancelAnimationFrame !== "undefined") {
      window.cancelAnimationFrame(timerId);
    }
    waitingTimeout = false;
    timerId = 0;
  }

  createEffect(
    () => props.gaze ?? null,
    (script) => {
      if (script) {
        gazeStart = clock;
        gazeActive = true;
        engine.setLook(script(0), clock - GAZE_STEP, GAZE_STEP);
        hold(TOUR_TIME);
      } else if (gazeActive) {
        gazeActive = false;
        engine.setLook(null, clock);
        hold(BotEngine.LOOK_MORPH);
      }
    },
  );

  createEffect(
    state,
    (nextState) => {
      if (engine.state !== nextState) {
        engine.setState(nextState, clock);
        hold(0);
        syncFrozen();
      }
    },
    { defer: true },
  );

  createEffect(
    expression,
    (nextExpression) => {
      engine.setExpression(nextExpression, clock);
      hold(0);
      syncFrozen();
    },
    { defer: true },
  );

  createEffect(
    () => Boolean(props.paused),
    (isPaused) => {
      if (isPaused) hold(0);
    },
    { defer: true },
  );

  createEffect(
    () => props.frozenAt,
    (frozen) => {
      if (frozen !== undefined) {
        redraw(frozen);
      } else {
        redraw(POSES[state()]);
      }
    },
    { defer: true },
  );

  createEffect(
    () => Boolean(props.follow) && props.frozenAt === undefined,
    (active) => {
      if (active) {
        window.addEventListener("pointermove", onPointerMove);
        document.addEventListener("pointerleave", onPointerLeave);
      } else {
        detachPointerListeners();
        releaseFollow();
      }
    },
  );

  createEffect(
    () =>
      mounted() &&
      props.frozenAt === undefined &&
      (!props.paused || Boolean(props.follow) || settling()) &&
      (!autoPause() || (inView() && visible())),
    (running) => {
      if (running) startLoop();
      else stopLoop();
    },
  );

  onSettled(() => {
    if (props.frozenAt !== undefined) return;
    const onVisibilityChange = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibilityChange);
    onVisibilityChange();
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            const latest = entries[entries.length - 1];
            if (latest) setInView(latest.isIntersecting);
          });
    if (svgElement) observer?.observe(svgElement);
    setMounted(true);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      observer?.disconnect();
    };
  });

  onCleanup(() => {
    stopLoop();
    detachPointerListeners();
  });

  const dotFill = (dot: BotDot): string =>
    dot.color ?? (dot.depth === undefined ? ink() : mixHex(paper(), ink(), dot.depth));

  const renderDots = () => (
    <For each={frame().dots}>
      {(dot) => (
        <Show
          when={dot.d}
          fallback={<circle cx={dot.x} cy={dot.y} r={dot.r} fill={dotFill(dot)} opacity={dot.opacity} />}
        >
          {(pathData) => (
            <path
              d={pathData()}
              transform={`translate(${dot.x} ${dot.y}) rotate(${dot.rot ?? 0}) scale(${RAYON})`}
              fill={dotFill(dot)}
              opacity={dot.opacity}
            />
          )}
        </Show>
      )}
    </For>
  );

  const renderAccent = (accent: NeoCharmAccentElement) => {
    const toneColor = neoCharmToneColor(ink(), accent.tone);
    if (accent.kind === "rect") {
      return (
        <rect
          x={accent.x}
          y={accent.y}
          width={accent.width}
          height={accent.height}
          rx={accent.rx}
          fill={toneColor}
          opacity={accent.opacity}
        />
      );
    }
    if (accent.fill) {
      return <path d={accent.d} fill={toneColor} opacity={accent.opacity} />;
    }
    return (
      <path
        d={accent.d}
        fill="none"
        stroke={toneColor}
        stroke-width={accent.strokeWidth ?? 5}
        stroke-linecap="round"
        stroke-linejoin="round"
        opacity={accent.opacity}
      />
    );
  };

  const activeMicroMotion = () =>
    props.frozenAt === undefined && props.microMotion && props.microMotion !== "none" ? props.microMotion : undefined;

  return (
    <svg
      ref={(element) => {
        svgElement = element;
      }}
      role="img"
      width={size()}
      height={size()}
      viewBox={`${-DEMI_VIEWBOX} ${-DEMI_VIEWBOX} ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
      aria-label={ariaLabel()}
      data-neo-charm={spec().id}
      data-neo-charm-motion={spec().signatureMotion}
      data-micro-motion={activeMicroMotion()}
      class={cx("neo-charm-svg", props.class)}
      style={props.style}
    >
      <defs>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x={-DEMI_VIEWBOX}
          y={-DEMI_VIEWBOX}
          width={VIEWBOX_SIZE}
          height={VIEWBOX_SIZE}
        >
          <path d={spec().bodyPath} fill={MASK_WHITE} />
          <For each={spec().extraMaskPaths ?? []}>{(extraPath) => <path d={extraPath} fill={MASK_WHITE} />}</For>
          <g transform={faceTransform()}>
            <For each={frame().eyes}>
              {(eye) => <path fill={MASK_BLACK} d={eye.d} transform={eye.matrix} opacity={eye.alpha} />}
            </For>
          </g>
          <Show when={frame().notch}>
            {(notch) => <circle fill={MASK_BLACK} cx={notch().x} cy={notch().y} r={notch().r} />}
          </Show>
        </mask>
        <For each={frame().arcs}>
          {(arc) => (
            <linearGradient
              id={`${uid}-${arc.id}`}
              gradientUnits="userSpaceOnUse"
              x1={arc.grad.x1}
              y1={arc.grad.y1}
              x2={arc.grad.x2}
              y2={arc.grad.y2}
            >
              <For each={arc.grad.stops}>
                {(stop, index) => (
                  <stop
                    offset={arc.grad.stops.length > 1 ? index() / (arc.grad.stops.length - 1) : 0}
                    stop-color={stop}
                  />
                )}
              </For>
            </linearGradient>
          )}
        </For>
      </defs>

      <g fill="none" stroke-linecap="round">
        <For each={frame().arcs}>
          {(arc) => (
            <path d={arc.back} stroke={`url(#${uid}-${arc.id})`} stroke-width={arc.width} opacity={arc.opacity} />
          )}
        </For>
      </g>

      <Show when={frame().dotsBehind}>
        <g>{renderDots()}</g>
      </Show>

      <g opacity={frame().bodyAlpha} class="neo-charm-body">
        <path d={spec().bodyPath} fill={paper()} />
        <For each={spec().extraMaskPaths ?? []}>
          {(extraPath) => <path class="neo-charm-outline-part" d={extraPath} fill={paper()} />}
        </For>
        <g mask={`url(#${maskId})`}>
          <rect x={-DEMI_VIEWBOX} y={-DEMI_VIEWBOX} width={VIEWBOX_SIZE} height={VIEWBOX_SIZE} fill={ink()} />
          <For each={spec().accents}>{(accent) => renderAccent(accent)}</For>
        </g>
      </g>

      <Show when={!frame().dotsBehind}>
        <g>{renderDots()}</g>
      </Show>

      <Show when={frame().notif}>
        {(notif) => <circle fill={NOTIF_BADGE_HEX} cx={notif().x} cy={notif().y} r={notif().r} />}
      </Show>

      <g fill="none" stroke-linecap="round">
        <For each={frame().arcs}>
          {(arc) => (
            <path d={arc.front} stroke={`url(#${uid}-${arc.id})`} stroke-width={arc.width} opacity={arc.opacity} />
          )}
        </For>
      </g>
    </svg>
  );
}
