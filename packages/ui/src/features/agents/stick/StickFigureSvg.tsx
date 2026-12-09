import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js";
import { useAmbientMotion } from "../../../ambient-motion";
import { documentSoftwareRendering } from "../../../document-rendering";
import { prefersReducedMotion, REDUCED_MOTION_QUERY } from "../../../utils";
import { poseAt, renderFigure, STICK_SMALL_SIZE, type StickPathItem, stickJitter } from "./stick-pose";
import { type StickFrame, type StickHandle, stickScheduler } from "./stick-scheduler";
import type { StickFigure } from "./stick-schema";
import "./stick-figure.css";

export interface StickFigureSvgProps {
  figure: StickFigure;
  /** Width and height in CSS pixels. Below 32 the strokes are heavier and steadier. */
  size: number;
  state?: "idle" | "working";
  /** Hover or click plays an action. */
  interactive?: boolean;
  /** The area of the 100x100 figure box to show. The app logo crops to the figure. */
  viewBox?: string;
  /** The brush width in viewBox units, in place of the one the size picks. */
  brushWidth?: number;
  /**
   * Plays this action (0, 1 or 2) once, through the shared scheduler: when the figure mounts, and again
   * each time `playKey` changes. A figure that is already acting, or may not move, ignores it.
   */
  playOnce?: number;
  playKey?: number;
  class?: string;
}

const restCache = new WeakMap<StickFigure, Map<string, StickPathItem[]>>();

/** The resting paths of a figure, drawn once per figure and size class and shared by every avatar of it. */
export function stickRestPaths(figure: StickFigure, size: number, width?: number): StickPathItem[] {
  const small = size < STICK_SMALL_SIZE;
  const key = `${small}:${width ?? ""}`;
  let bySize = restCache.get(figure);
  if (!bySize) {
    bySize = new Map();
    restCache.set(figure, bySize);
  }
  const cached = bySize.get(key);
  if (cached) return cached;
  const paths = renderFigure(poseAt(figure, null, 0), { seed: figure.seed, size, width });
  bySize.set(key, paths);
  return paths;
}

/**
 * A stick figure avatar drawn with the hand-drawn brush. It rests until the shared scheduler plays an
 * action: now and then by itself, on hover or click when interactive, and one after another while
 * working. With reduced motion, software rendering or a background window it only rests.
 */
export function StickFigureSvg(props: StickFigureSvgProps) {
  const [reduced, setReduced] = createSignal(prefersReducedMotion());
  const ambientMotion = useAmbientMotion();
  const motionAllowed = () => !reduced() && !documentSoftwareRendering() && ambientMotion();
  const [frame, setFrame] = createSignal<StickFrame | null>(null);
  let element: SVGSVGElement | undefined;
  let handle: StickHandle | undefined;

  const paths = createMemo(() => {
    const current = frame();
    if (!current || !motionAllowed()) return stickRestPaths(props.figure, props.size, props.brushWidth);
    return renderFigure(poseAt(props.figure, current.action, current.k), {
      seed: props.figure.seed,
      size: props.size,
      jitter: stickJitter(current.elapsed),
      width: props.brushWidth,
    });
  });

  createEffect(
    () => [props.playOnce, props.playKey] as const,
    ([action]) => {
      if (action !== undefined) handle?.play(action);
    },
  );

  createEffect(
    () => props.state === "working" && motionAllowed(),
    (working) => {
      handle?.setWorking(working);
    },
  );

  onSettled(() => {
    const media = window.matchMedia?.(REDUCED_MOTION_QUERY);
    const syncReduced = () => setReduced(media?.matches ?? false);
    media?.addEventListener?.("change", syncReduced);
    const figure = props.figure;
    handle = stickScheduler().register({
      durations: figure.actions.map((action) => action.dur),
      motionAllowed,
      onFrame: setFrame,
    });
    handle.setWorking(props.state === "working" && motionAllowed());
    if (props.playOnce !== undefined) handle.play(props.playOnce);
    const poke = () => {
      if (props.interactive) handle?.poke();
    };
    element?.addEventListener("pointerenter", poke);
    element?.addEventListener("click", poke);
    return () => {
      media?.removeEventListener?.("change", syncReduced);
      element?.removeEventListener("pointerenter", poke);
      element?.removeEventListener("click", poke);
      handle?.dispose();
      handle = undefined;
    };
  });

  return (
    <svg
      ref={element}
      class={`stick-figure ${props.class ?? ""}`}
      viewBox={props.viewBox ?? "0 0 100 100"}
      width={props.size}
      height={props.size}
      aria-hidden="true"
      data-stick-figure={props.figure.id}
    >
      <For each={paths()}>{(path) => <path d={path.d} opacity={path.op < 1 ? path.op : undefined} />}</For>
    </svg>
  );
}
