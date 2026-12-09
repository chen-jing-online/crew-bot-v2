import { expressionShowsCheeks, expressionSizeTier, expressionStrokeWidth } from "@crewbot/brand";
import { STICK_LOGO_VIEW_BOX } from "@crewbot/brand/stick-logo-shape";
import { createEffect, createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { useAmbientMotion } from "../../../ambient-motion";
import { documentSoftwareRendering } from "../../../document-rendering";
import { cx, prefersReducedMotion, REDUCED_MOTION_QUERY } from "../../../utils";
import { type ExpressionWorkingHandle, expressionWorkingCoordinator } from "./expression-coordinator";
import type { ExpressionFace, ExpressionFaceId } from "./expression-faces";
import "./expression-avatar.css";

const SVG_NS = "http://www.w3.org/2000/svg";
const CHEEKS_PATH = "M9 28 l1 1.5 M12 28 l1 1.5 M36 28 l-1 1.5 M39 28 l-1 1.5";
const HEART_LEFT =
  "M18 24 c-4 -3 -5 -5 -3.5 -6.5 c1.2 -1.2 3 -.6 3.5 .6 c.5 -1.2 2.3 -1.8 3.5 -.6 c1.5 1.5 .5 3.5 -3.5 6.5z";
const HEART_RIGHT =
  "M30 24 c-4 -3 -5 -5 -3.5 -6.5 c1.2 -1.2 3 -.6 3.5 .6 c.5 -1.2 2.3 -1.8 3.5 -.6 c1.5 1.5 .5 3.5 -3.5 6.5z";

export interface ExpressionAvatarSvgProps {
  face: ExpressionFace;
  /** Rendered pixel width/height used to select 18 / 24 / 32 / 48px line weights and cheeks. */
  size: number;
  state?: "idle" | "working";
  interactive?: boolean;
  /** Controlled hover signal when a parent button (such as a picker tile) drives hover preview. */
  hovered?: boolean;
  class?: string;
}

/**
 * Pure inline SVG expression avatar inside a circular line shell, adapting stroke width and cheeks
 * across four size tiers (18 / 24 / 32 / 48px) and coordinating working motion to one avatar on screen.
 */
export function ExpressionAvatarSvg(props: ExpressionAvatarSvgProps) {
  const [reduced, setReduced] = createSignal(prefersReducedMotion());
  const ambientMotion = useAmbientMotion();
  const motionAllowed = () => !reduced() && !documentSoftwareRendering() && ambientMotion();
  const [pointerHovered, setPointerHovered] = createSignal(false);
  const [coordinatorActive, setCoordinatorActive] = createSignal(false);
  let handle: ExpressionWorkingHandle | undefined;

  const tier = () => expressionSizeTier(props.size);
  const showCheeks = () => expressionShowsCheeks(props.size);
  const strokeWidth = () => expressionStrokeWidth(tier());
  const dotRadius = () => (showCheeks() ? "1.8" : "2.1");
  const mehDotRadius = () => (showCheeks() ? "1.4" : "1.7");
  const fineStroke = () => (showCheeks() ? "1.45" : "1.8");

  const isHovered = () => Boolean(props.hovered) || pointerHovered();
  const motionState = (): "rest" | "hover" | "working" => {
    if (!motionAllowed()) return "rest";
    if (coordinatorActive()) return "working";
    if (isHovered()) return "hover";
    return "rest";
  };

  createEffect(
    () => props.state === "working",
    (working) => {
      handle?.setWorking(working);
    },
  );

  createEffect(motionAllowed, () => {
    handle?.syncMotion();
  });

  onSettled(() => {
    const media = window.matchMedia?.(REDUCED_MOTION_QUERY);
    const syncReduced = () => {
      setReduced(media?.matches ?? false);
      handle?.syncMotion();
    };
    media?.addEventListener?.("change", syncReduced);
    handle = expressionWorkingCoordinator().register({
      motionAllowed,
      onActiveChange: setCoordinatorActive,
    });
    handle.setWorking(props.state === "working");
    return () => {
      media?.removeEventListener?.("change", syncReduced);
      handle?.dispose();
      handle = undefined;
    };
  });

  return (
    <svg
      class={cx("expression-avatar", props.class)}
      viewBox={STICK_LOGO_VIEW_BOX}
      width={props.size}
      height={props.size}
      stroke-width={strokeWidth()}
      aria-hidden="true"
      data-expression={props.face.id}
      data-size-tier={String(tier())}
      data-motion-state={motionState()}
      onPointerEnter={() => {
        if (props.interactive) setPointerHovered(true);
      }}
      onPointerLeave={() => {
        if (pointerHovered()) setPointerHovered(false);
      }}
    >
      <circle class="expr-shell" cx="24" cy="24" r="21" />
      <g class="expr-face">
        <Switch>
          <Match when={props.face.id === "smile"}>
            <g class="expr-eyes expr-part">
              <circle class="expr-fill" cx="18" cy="21" r={dotRadius()} />
              <circle class="expr-fill" cx="30" cy="21" r={dotRadius()} />
            </g>
            <path d="M19 27 q5 6 10 0" />
          </Match>
          <Match when={props.face.id === "laugh"}>
            <circle class="expr-fill" cx="18" cy="20" r={dotRadius()} />
            <circle class="expr-fill" cx="30" cy="20" r={dotRadius()} />
            <path d="M17 26 h14 q0 8 -7 8 q-7 0 -7 -8z" />
          </Match>
          <Match when={props.face.id === "happy"}>
            <path d="M15 22 q3 -4 6 0 M27 22 q3 -4 6 0" />
            <path d="M21 28 q3 3 6 0" />
          </Match>
          <Match when={props.face.id === "squint"}>
            <path d="M15 18 l5 3 l-5 3 M33 18 l-5 3 l5 3" />
            <path d="M20 28 h8 q0 5 -4 5 q-4 0 -4 -5z" />
          </Match>
          <Match when={props.face.id === "love"}>
            <path class="expr-heart expr-part expr-fill" d={HEART_LEFT} />
            <path class="expr-heart expr-part expr-fill" d={HEART_RIGHT} />
            <path d="M25 28 q-2 1 0 2 q-2 1 0 2" />
          </Match>
          <Match when={props.face.id === "wow"}>
            <circle cx="18" cy="20" r="3.5" />
            <circle cx="30" cy="20" r="3.5" />
            <circle cx="24" cy="30" r="2.5" />
          </Match>
          <Match when={props.face.id === "angry"}>
            <path d="M14 17 l7 3 M34 17 l-7 3" />
            <circle class="expr-fill" cx="18" cy="22" r={dotRadius()} />
            <circle class="expr-fill" cx="30" cy="22" r={dotRadius()} />
            <path d="M20 31 q4 -4 8 0" />
          </Match>
          <Match when={props.face.id === "worried"}>
            <circle class="expr-fill" cx="18" cy="21" r={dotRadius()} />
            <circle class="expr-fill" cx="30" cy="21" r={dotRadius()} />
            <path class="expr-mouth expr-part" d="M17 30 q2 -3 3.5 0 q2 3 3.5 0 q2 -3 3.5 0 q2 3 3.5 0" />
          </Match>
          <Match when={props.face.id === "dizzy"}>
            <g class="expr-xeye expr-part">
              <path d="M16 18 l4 4 M20 18 l-4 4" />
            </g>
            <g class="expr-xeye expr-part">
              <path d="M28 18 l4 4 M32 18 l-4 4" />
            </g>
            <path d="M18 28 h12 M23 28 v3 q0 3 3 3 q3 0 3 -3 v-3" />
          </Match>
          <Match when={props.face.id === "money"}>
            <path
              class="expr-coin expr-part"
              d="M18 15.8 V25.2 M20.1 18 C20.1 16.8 15.9 16.8 15.9 18.5 C15.9 20.3 20.1 20.2 20.1 22 C20.1 23.7 15.9 23.7 15.9 22.5"
              stroke-width={fineStroke()}
            />
            <path
              class="expr-coin expr-part"
              d="M30 15.8 V25.2 M32.1 18 C32.1 16.8 27.9 16.8 27.9 18.5 C27.9 20.3 32.1 20.2 32.1 22 C32.1 23.7 27.9 23.7 27.9 22.5"
              stroke-width={fineStroke()}
            />
            <path d="M21 27 l3 6 l3 -6 M22.5 30 h3" />
          </Match>
          <Match when={props.face.id === "star"}>
            <path
              class="expr-spark expr-part"
              d="M18 16 l1.2 3.3 l3.3 1.2 l-3.3 1.2 l-1.2 3.3 l-1.2 -3.3 l-3.3 -1.2 l3.3 -1.2z"
            />
            <path
              class="expr-spark expr-part"
              d="M30 16 l1.2 3.3 l3.3 1.2 l-3.3 1.2 l-1.2 3.3 l-1.2 -3.3 l-3.3 -1.2 l3.3 -1.2z"
            />
            <path d="M21 28 h6 v4 q0 3 -3 3 q-3 0 -3 -3z" />
          </Match>
          <Match when={props.face.id === "wink"}>
            <g class="expr-lid expr-part">
              <circle class="expr-fill" cx="18" cy="21" r={dotRadius()} />
            </g>
            <path d="M28 19 l4 2 l-4 2" />
            <path d="M19 28 q5 4 10 0 M24 29.5 q0 4 2.5 3.5 q1.5 -.5 .5 -3" />
          </Match>
          <Match when={props.face.id === "cat"}>
            <circle class="expr-fill" cx="18" cy="21" r={dotRadius()} />
            <circle class="expr-fill" cx="30" cy="21" r={dotRadius()} />
            <path d="M19 28 q2.5 3 5 0 q2.5 3 5 0" />
            <Show when={showCheeks()}>
              <g class="expr-blush">
                <path class="expr-cheeks" d={CHEEKS_PATH} stroke-width="1.4" />
              </g>
            </Show>
          </Match>
          <Match when={props.face.id === "meh"}>
            <g class="expr-eyes expr-part">
              <path d="M14 20 h7 M27 20 h7" />
              <circle class="expr-fill" cx="19" cy="22" r={mehDotRadius()} />
              <circle class="expr-fill" cx="32" cy="22" r={mehDotRadius()} />
            </g>
            <path d="M22 30 h4" />
          </Match>
          <Match when={props.face.id === "kiss"}>
            <path d="M15 21 q3 2 6 0 M27 21 q3 2 6 0" />
            <path class="expr-mouth expr-part" d="M24 26 q-3 1.5 0 3 q-3 1.5 0 3" />
          </Match>
          <Match when={props.face.id === "sleep"}>
            <path d="M15 21 q3 3 6 0 M27 21 q3 3 6 0" />
            <circle cx="24" cy="30" r="1.6" />
          </Match>
        </Switch>
        <Show when={props.face.id !== "cat" && showCheeks()}>
          <path class="expr-cheeks" d={CHEEKS_PATH} stroke-width="1.4" />
        </Show>
      </g>
      <Show when={props.face.id === "sleep"}>
        <path class="expr-z expr-part" d="M33.5 10.5 h3.6 l-3.6 4 h3.6" stroke-width={fineStroke()} />
      </Show>
    </svg>
  );
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}

/** Builds a standalone static SVG element for imperative DOM call sites (mention tokens, share canvases). */
export function buildStaticExpressionSvg(faceId: ExpressionFaceId, size = 20): SVGSVGElement {
  const tier = expressionSizeTier(size);
  const showCheeks = expressionShowsCheeks(size);
  const stroke = String(expressionStrokeWidth(tier));
  const dotR = showCheeks ? "1.8" : "2.1";
  const mehR = showCheeks ? "1.4" : "1.7";
  const fineStroke = showCheeks ? "1.45" : "1.8";

  const svg = svgEl("svg", {
    viewBox: STICK_LOGO_VIEW_BOX,
    class: "expression-avatar",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": stroke,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "data-expression": faceId,
    "data-size-tier": String(tier),
    "data-motion-state": "rest",
    "aria-hidden": "true",
    focusable: "false",
  });
  const add = (...nodes: SVGElement[]) => {
    for (const node of nodes) svg.appendChild(node);
  };
  add(svgEl("circle", { cx: "24", cy: "24", r: "21" }));

  const dot = (cx: string, cy: string, r = dotR) =>
    svgEl("circle", { cx, cy, r, fill: "currentColor", stroke: "none" });
  const strokePath = (d: string, extra: Record<string, string> = {}) => svgEl("path", { d, fill: "none", ...extra });

  switch (faceId) {
    case "smile":
      add(dot("18", "21"), dot("30", "21"), strokePath("M19 27 q5 6 10 0"));
      break;
    case "laugh":
      add(dot("18", "20"), dot("30", "20"), strokePath("M17 26 h14 q0 8 -7 8 q-7 0 -7 -8z"));
      break;
    case "happy":
      add(strokePath("M15 22 q3 -4 6 0 M27 22 q3 -4 6 0"), strokePath("M21 28 q3 3 6 0"));
      break;
    case "squint":
      add(strokePath("M15 18 l5 3 l-5 3 M33 18 l-5 3 l5 3"), strokePath("M20 28 h8 q0 5 -4 5 q-4 0 -4 -5z"));
      break;
    case "love":
      add(
        svgEl("path", { d: HEART_LEFT, fill: "currentColor", stroke: "none" }),
        svgEl("path", { d: HEART_RIGHT, fill: "currentColor", stroke: "none" }),
        strokePath("M25 28 q-2 1 0 2 q-2 1 0 2"),
      );
      break;
    case "wow":
      add(
        svgEl("circle", { cx: "18", cy: "20", r: "3.5" }),
        svgEl("circle", { cx: "30", cy: "20", r: "3.5" }),
        svgEl("circle", { cx: "24", cy: "30", r: "2.5" }),
      );
      break;
    case "angry":
      add(strokePath("M14 17 l7 3 M34 17 l-7 3"), dot("18", "22"), dot("30", "22"), strokePath("M20 31 q4 -4 8 0"));
      break;
    case "worried":
      add(dot("18", "21"), dot("30", "21"), strokePath("M17 30 q2 -3 3.5 0 q2 3 3.5 0 q2 -3 3.5 0 q2 3 3.5 0"));
      break;
    case "dizzy":
      add(
        strokePath("M16 18 l4 4 M20 18 l-4 4 M28 18 l4 4 M32 18 l-4 4"),
        strokePath("M18 28 h12 M23 28 v3 q0 3 3 3 q3 0 3 -3 v-3"),
      );
      break;
    case "money":
      add(
        strokePath(
          "M18 15.8 V25.2 M20.1 18 C20.1 16.8 15.9 16.8 15.9 18.5 C15.9 20.3 20.1 20.2 20.1 22 C20.1 23.7 15.9 23.7 15.9 22.5",
          { "stroke-width": fineStroke },
        ),
        strokePath(
          "M30 15.8 V25.2 M32.1 18 C32.1 16.8 27.9 16.8 27.9 18.5 C27.9 20.3 32.1 20.2 32.1 22 C32.1 23.7 27.9 23.7 27.9 22.5",
          { "stroke-width": fineStroke },
        ),
        strokePath("M21 27 l3 6 l3 -6 M22.5 30 h3"),
      );
      break;
    case "star":
      add(
        strokePath("M18 16 l1.2 3.3 l3.3 1.2 l-3.3 1.2 l-1.2 3.3 l-1.2 -3.3 l-3.3 -1.2 l3.3 -1.2z"),
        strokePath("M30 16 l1.2 3.3 l3.3 1.2 l-3.3 1.2 l-1.2 3.3 l-1.2 -3.3 l-3.3 -1.2 l3.3 -1.2z"),
        strokePath("M21 28 h6 v4 q0 3 -3 3 q-3 0 -3 -3z"),
      );
      break;
    case "wink":
      add(
        dot("18", "21"),
        strokePath("M28 19 l4 2 l-4 2"),
        strokePath("M19 28 q5 4 10 0 M24 29.5 q0 4 2.5 3.5 q1.5 -.5 .5 -3"),
      );
      break;
    case "cat":
      add(dot("18", "21"), dot("30", "21"), strokePath("M19 28 q2.5 3 5 0 q2.5 3 5 0"));
      break;
    case "meh":
      add(strokePath("M14 20 h7 M27 20 h7"), dot("19", "22", mehR), dot("32", "22", mehR), strokePath("M22 30 h4"));
      break;
    case "kiss":
      add(strokePath("M15 21 q3 2 6 0 M27 21 q3 2 6 0"), strokePath("M24 26 q-3 1.5 0 3 q-3 1.5 0 3"));
      break;
    case "sleep":
      add(
        strokePath("M15 21 q3 3 6 0 M27 21 q3 3 6 0"),
        svgEl("circle", { cx: "24", cy: "30", r: "1.6" }),
        strokePath("M33.5 10.5 h3.6 l-3.6 4 h3.6", { "stroke-width": fineStroke }),
      );
      break;
  }
  if (showCheeks) add(strokePath(CHEEKS_PATH, { "stroke-width": "1.4" }));
  return svg;
}
