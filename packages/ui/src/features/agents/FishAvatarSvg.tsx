import type { AvatarStyle, SupportedAvatarSilhouetteId } from "@crewbot/brand/bloub-avatar";
import type { AvatarMood } from "@crewbot/brand/bloub-avatar-motion";
import {
  type FishAvatarStyle,
  type FishColorPalette,
  type FishSpeciesId,
  fishColorPalette,
  fishSpeciesForSilhouette,
} from "@crewbot/brand/fish-avatar";
import type { ExpressionId } from "@norbert_bodziony/bloub";
import { createEffect, createMemo, createSignal, createUniqueId, Show } from "solid-js";
import { FISH_SHAPE_BY_ID, type FishEyePlacement, type FishPathLayer } from "./fish-shapes";

export interface FishAvatarSvgProps {
  readonly shape: SupportedAvatarSilhouetteId;
  readonly species?: FishSpeciesId | undefined;
  readonly color: string;
  readonly expression: ExpressionId;
  readonly avatarStyle?: FishAvatarStyle | AvatarStyle | undefined;
  readonly mood?: AvatarMood | undefined;
  readonly state?: string | undefined;
  readonly size?: number | undefined;
  readonly paused?: boolean | undefined;
  readonly fps?: number | undefined;
  readonly initialPhase?: number | undefined;
  readonly follow?: boolean | undefined;
  readonly eyeScale?: number | undefined;
  readonly transition?: boolean | undefined;
  readonly ariaLabel?: string | undefined;
  readonly class?: string | undefined;
  readonly style?: Record<string, string | undefined> | undefined;
}

function resolveFishStyle(style: FishAvatarStyle | AvatarStyle | undefined): FishAvatarStyle {
  if (style === "wireframe") return "wireframe";
  return "sketch3d";
}

function resolveLayerFill(mode: FishPathLayer["fillMode"], palette: FishColorPalette, isWire: boolean): string {
  if (isWire || mode === "none") return "none";
  switch (mode) {
    case "extrude":
      return palette.extrude;
    case "wash":
      return palette.wash;
    case "paper":
      return "var(--fish-band-fill, #FFFDF8)";
    default:
      return palette.fill;
  }
}

function renderExpressionEyes(
  expression: ExpressionId,
  eyes: FishEyePlacement,
  isWire: boolean,
  ink: string,
  eyeScale: number,
  mood: AvatarMood | undefined,
  state: string | undefined,
) {
  const near = eyes.near;
  const far = eyes.far;
  const ns = (near.scale ?? 1) * eyeScale;
  const fsx = (far.scaleX ?? 0.72) * eyeScale;
  const fsy = (far.scaleY ?? 0.85) * eyeScale;
  const scleraFill = isWire ? "none" : "var(--fish-eye-sclera, #FFFDF9)";

  if (mood === "failed" || state === "error") {
    return (
      <g class="fish-avatar-eyes" data-expression="failed">
        <g
          transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}
          stroke={ink}
          stroke-width="2.1"
          stroke-linecap="round"
        >
          <line x1="-2.4" y1="-2.4" x2="2.4" y2="2.4" />
          <line x1="2.4" y1="-2.4" x2="-2.4" y2="2.4" />
        </g>
        <g
          transform={`translate(${near.x} ${near.y}) scale(${ns})`}
          stroke={ink}
          stroke-width="2.1"
          stroke-linecap="round"
        >
          <line x1="-2.8" y1="-2.8" x2="2.8" y2="2.8" />
          <line x1="2.8" y1="-2.8" x2="-2.8" y2="2.8" />
        </g>
      </g>
    );
  }

  if (mood === "asleep" || state === "sleeping" || expression === "somnolent") {
    return (
      <g class="fish-avatar-eyes" data-expression="somnolent">
        <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
          <path d="M -2.8 -0.3 Q 0 3.1 2.8 -0.3" fill="none" stroke={ink} stroke-width="2.0" stroke-linecap="round" />
        </g>
        <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
          <path d="M -3.5 -0.3 Q 0 3.5 3.5 -0.3" fill="none" stroke={ink} stroke-width="2.05" stroke-linecap="round" />
        </g>
      </g>
    );
  }

  if (state === "wink") {
    return (
      <g class="fish-avatar-eyes" data-expression="wink">
        <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
          <ellipse cx="0" cy="0" rx="2.2" ry="2.95" fill={ink} />
        </g>
        <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
          <path d="M -3.6 0.6 Q 0 -3.8 3.6 0.6" fill="none" stroke={ink} stroke-width="2.2" stroke-linecap="round" />
        </g>
      </g>
    );
  }

  const effectiveExpression: ExpressionId = state === "wide" ? "surpris" : expression;

  switch (effectiveExpression) {
    case "heureux":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <path d="M -3.0 0.9 Q 0 -3.8 2.8 0.9" fill="none" stroke={ink} stroke-width="2.15" stroke-linecap="round" />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <path d="M -3.7 0.9 Q 0 -4.4 3.7 0.9" fill="none" stroke={ink} stroke-width="2.15" stroke-linecap="round" />
          </g>
        </g>
      );

    case "hilare":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <path
              d="M -2.8 -1.8 L 1.8 0.2 L -2.8 2.2"
              fill="none"
              stroke={ink}
              stroke-width="2.1"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <path
              d="M -3.4 -2.2 L 2.4 0.2 L -3.4 2.5"
              fill="none"
              stroke={ink}
              stroke-width="2.15"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </g>
        </g>
      );

    case "surpris":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <circle cx="0" cy="0" r="3.1" fill={scleraFill} stroke={ink} stroke-width="1.9" />
            <circle cx="0.4" cy="0" r="1.1" fill={ink} />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <circle cx="0" cy="0" r="4.0" fill={scleraFill} stroke={ink} stroke-width="1.95" />
            <circle cx="0.5" cy="0" r="1.35" fill={ink} />
          </g>
        </g>
      );

    case "excite":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <path d="M 0 -3.4 L 0.9 -0.9 L 3.4 0 L 0.9 0.9 L 0 3.4 L -0.9 0.9 L -3.4 0 L -0.9 -0.9 Z" fill={ink} />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <path
              d="M 0 -4.2 L 1.15 -1.15 L 4.2 0 L 1.15 1.15 L 0 4.2 L -1.15 1.15 L -4.2 0 L -1.15 -1.15 Z"
              fill={ink}
            />
          </g>
        </g>
      );

    case "curieux":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <ellipse cx="0" cy="0.3" rx="2.0" ry="2.5" fill={ink} />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <circle cx="0" cy="0" r="4.1" fill={scleraFill} stroke={ink} stroke-width="1.9" />
            <circle cx="0.95" cy="-0.3" r="2.05" fill={ink} />
          </g>
        </g>
      );

    case "fier":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <ellipse cx="0" cy="0.6" rx="2.1" ry="2.6" fill={ink} />
            <path d="M -2.8 -2.4 L 2.8 -3.8" stroke={ink} stroke-width="1.9" stroke-linecap="round" />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <ellipse cx="0" cy="0.8" rx="2.7" ry="3.2" fill={ink} />
            <path d="M -4.0 -4.0 L 3.5 -2.0" stroke={ink} stroke-width="2.0" stroke-linecap="round" />
          </g>
        </g>
      );

    case "colere":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <ellipse cx="0" cy="0.9" rx="2.1" ry="2.4" fill={ink} />
            <path d="M -2.6 -1.5 L 2.8 -3.6" stroke={ink} stroke-width="2.1" stroke-linecap="round" />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <ellipse cx="0" cy="1.0" rx="2.6" ry="2.9" fill={ink} />
            <path d="M -3.8 -3.6 L 3.6 -1.2" stroke={ink} stroke-width="2.2" stroke-linecap="round" />
          </g>
        </g>
      );

    case "triste":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <ellipse cx="0" cy="0.8" rx="2.0" ry="2.5" fill={ink} />
            <path d="M -2.8 -3.4 L 2.8 -1.6" stroke={ink} stroke-width="1.9" stroke-linecap="round" />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <ellipse cx="0" cy="0.9" rx="2.5" ry="3.0" fill={ink} />
            <path d="M -3.8 -1.4 L 3.5 -3.8" stroke={ink} stroke-width="2.0" stroke-linecap="round" />
          </g>
        </g>
      );

    case "effraye":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <ellipse cx="0" cy="0.3" rx="2.7" ry="3.4" fill={scleraFill} stroke={ink} stroke-width="1.85" />
            <circle cx="0" cy="0.4" r="1.0" fill={ink} />
            <path
              d="M -2.6 -4.4 Q 0 -5.6 2.6 -4.0"
              fill="none"
              stroke={ink}
              stroke-width="1.6"
              stroke-linecap="round"
            />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <ellipse cx="0" cy="0.3" rx="3.4" ry="4.2" fill={scleraFill} stroke={ink} stroke-width="1.9" />
            <circle cx="0" cy="0.4" r="1.2" fill={ink} />
            <path
              d="M -3.4 -5.0 Q 0 -6.4 3.4 -4.6"
              fill="none"
              stroke={ink}
              stroke-width="1.7"
              stroke-linecap="round"
            />
          </g>
        </g>
      );

    case "mefiant":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <path d="M -3.0 -0.8 L 3.0 -0.8" stroke={ink} stroke-width="2.1" stroke-linecap="round" />
            <ellipse cx="0.8" cy="0.7" rx="1.9" ry="1.5" fill={ink} />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <path d="M -3.8 -0.9 L 3.8 -0.9" stroke={ink} stroke-width="2.2" stroke-linecap="round" />
            <ellipse cx="1.0" cy="0.8" rx="2.3" ry="1.8" fill={ink} />
          </g>
        </g>
      );

    case "confus":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <circle cx="0" cy="0.4" r="1.9" fill={ink} />
            <path
              d="M -2.6 -3.2 Q 0 -4.8 2.6 -2.6"
              fill="none"
              stroke={ink}
              stroke-width="1.8"
              stroke-linecap="round"
            />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <circle cx="0" cy="0.2" r="3.8" fill={scleraFill} stroke={ink} stroke-width="1.9" />
            <circle cx="-0.4" cy="0.3" r="1.5" fill={ink} />
            <path d="M -3.6 -4.6 L 3.4 -3.2" stroke={ink} stroke-width="1.85" stroke-linecap="round" />
          </g>
        </g>
      );

    case "timide":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <ellipse cx="0" cy="0.8" rx="1.9" ry="2.3" fill={ink} />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <ellipse cx="0" cy="0.9" rx="2.3" ry="2.8" fill={ink} />
            <path
              d="M -5.2 4.2 L -3.6 2.6 M -2.8 4.6 L -1.2 3.0"
              stroke={ink}
              stroke-width="1.45"
              stroke-linecap="round"
              opacity="0.75"
            />
          </g>
        </g>
      );

    case "blase":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <line x1="-2.9" y1="-0.2" x2="2.9" y2="-0.2" stroke={ink} stroke-width="2.2" stroke-linecap="round" />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <line x1="-3.7" y1="-0.2" x2="3.7" y2="-0.2" stroke={ink} stroke-width="2.35" stroke-linecap="round" />
          </g>
        </g>
      );

    case "neutre":
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <ellipse cx="0" cy="0" rx="1.95" ry="2.85" fill={ink} />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <ellipse cx="0" cy="0" rx="2.25" ry="3.25" fill={ink} />
          </g>
        </g>
      );

    default:
      if (isWire) {
        return (
          <g class="fish-avatar-eyes" data-expression={expression}>
            <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
              <ellipse cx="0" cy="0" rx="2.2" ry="2.95" fill={ink} />
            </g>
            <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
              <ellipse cx="0" cy="0" rx="3.35" ry="3.75" fill="none" stroke={ink} stroke-width="1.85" />
              <circle cx="0.7" cy="-0.3" r="1.55" fill={ink} />
            </g>
          </g>
        );
      }
      return (
        <g class="fish-avatar-eyes" data-expression={expression}>
          <g transform={`translate(${far.x} ${far.y}) scale(${fsx} ${fsy})`}>
            <ellipse cx="0" cy="0" rx="2.3" ry="3.05" fill={ink} />
            <circle cx="0.55" cy="-0.9" r="0.8" fill="#FFFDF9" />
          </g>
          <g transform={`translate(${near.x} ${near.y}) scale(${ns})`}>
            <ellipse cx="0" cy="0" rx="2.85" ry="3.5" fill={ink} />
            <circle cx="0.95" cy="-1.15" r="1.1" fill="#FFFDF9" />
          </g>
        </g>
      );
  }
}

export function FishAvatarSvg(props: FishAvatarSvgProps) {
  let svgRef: SVGSVGElement | undefined;
  const uid = createUniqueId();
  const bodyClipId = `fish-body-clip-${uid}`;
  const backMaskId = `fish-back-mask-${uid}`;

  const species = createMemo<FishSpeciesId>(() => props.species ?? fishSpeciesForSilhouette(props.shape));
  const geometry = createMemo(() => FISH_SHAPE_BY_ID[species()]);
  const fishStyle = createMemo<FishAvatarStyle>(() => resolveFishStyle(props.avatarStyle));
  const isWire = createMemo(() => fishStyle() === "wireframe");
  const palette = createMemo(() => fishColorPalette(props.color));

  // Animation phase (0..2π continuous when unpaused)
  const [phase, setPhase] = createSignal((props.initialPhase ?? 0) * Math.PI * 2);
  const [pointerOffset, setPointerOffset] = createSignal<{ x: number; y: number }>({ x: 0, y: 0 });

  createEffect(
    () => ({ paused: props.paused, fps: props.fps, mood: props.mood }),
    ({ paused, fps, mood }) => {
      if (paused !== false) return;
      if (typeof window === "undefined") return;

      const targetFps = Math.max(8, Math.min(60, fps ?? 30));
      const frameInterval = 1000 / targetFps;
      let rafId = 0;
      let lastTime = performance.now();

      const step = (now: number) => {
        if (now - lastTime >= frameInterval) {
          const dt = Math.min(0.1, (now - lastTime) / 1000);
          lastTime = now;
          const speed = mood === "working" || mood === "connecting" ? 5.2 : 3.4;
          setPhase((prev) => (prev + dt * speed) % (Math.PI * 20));
        }
        rafId = window.requestAnimationFrame(step);
      };

      rafId = window.requestAnimationFrame(step);
      return () => window.cancelAnimationFrame(rafId);
    },
  );

  createEffect(
    () => Boolean(props.follow),
    (follow) => {
      if (!follow || typeof window === "undefined") {
        setPointerOffset({ x: 0, y: 0 });
        return;
      }

      const onMove = (event: PointerEvent) => {
        if (!svgRef) return;
        const rect = svgRef.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const cx = rect.left + rect.width * 0.65;
        const cy = rect.top + rect.height * 0.45;
        const dx = event.clientX - cx;
        const dy = event.clientY - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const factor = Math.min(1, dist / 120);
        setPointerOffset({
          x: (dx / dist) * 1.9 * factor,
          y: (dy / dist) * 1.4 * factor,
        });
      };

      window.addEventListener("pointermove", onMove, { passive: true });
      return () => window.removeEventListener("pointermove", onMove);
    },
  );

  const activeAnim = createMemo(() => props.paused === false);
  const tailSwingDeg = createMemo(() => (activeAnim() ? Math.sin(phase()) * 7.5 : 0));
  const finSwingDeg = createMemo(() => (activeAnim() ? Math.cos(phase() * 1.15) * 6.5 : 0));
  const bodyBobY = createMemo(() => (activeAnim() ? Math.sin(phase() * 0.5) * 1.2 : 0));
  const failShakeX = createMemo(() =>
    activeAnim() && (props.mood === "failed" || props.state === "error") ? Math.sin(phase() * 2.5) * 1.8 : 0,
  );

  const inkStroke = createMemo(() => (isWire() ? "var(--fish-wire-color)" : "var(--fish-ink, #23201C)"));
  const moodInk = createMemo(() =>
    isWire() ? "var(--fish-wire-color)" : "var(--fish-mood-ink, var(--fish-ink, #23201C))",
  );

  const showBubbles = createMemo(
    () =>
      props.mood === "working" ||
      props.mood === "connecting" ||
      props.state === "thinking" ||
      props.state === "working" ||
      props.state === "connecting",
  );
  const showWaitBubble = createMemo(() => props.mood === "waiting" || props.state === "waiting");
  const showSleepZ = createMemo(() => props.mood === "asleep" || props.state === "sleeping");

  const bubbleLift = createMemo(() => (activeAnim() ? (phase() * 1.6) % 8 : 0));

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 100 100"
      width={props.size ?? 100}
      height={props.size ?? 100}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role={props.ariaLabel ? "img" : undefined}
      aria-label={props.ariaLabel || undefined}
      aria-hidden={props.ariaLabel ? undefined : "true"}
      data-fish-species={species()}
      data-fish-style={fishStyle()}
      data-fish-mood={props.mood ?? "idle"}
      class={`bloub-avatar-svg fish-avatar-svg ${isWire() ? "fish-avatar-wireframe" : "fish-avatar-sketch3d"}${props.class ? ` ${props.class}` : ""}`}
      style={{
        "--fish-wire-light": palette().wireLight,
        "--fish-wire-dark": palette().wireDark,
        "--fish-wire-color": "var(--fish-wire-tone, var(--fish-wire-light))",
        ...props.style,
      }}
    >
      <Show when={isWire()}>
        <defs>
          <clipPath id={bodyClipId}>
            <path d={geometry().body} />
          </clipPath>
          <mask id={backMaskId}>
            <rect x="-10" y="-10" width="120" height="120" fill="white" />
            <path d={geometry().body} fill="black" />
          </mask>
        </defs>
      </Show>
      <g class="fish-avatar-stage" transform={`translate(${failShakeX().toFixed(2)} ${bodyBobY().toFixed(2)})`}>
        {/* 1. Far-side fins & tail (2.5D sketch3d depth layer; omitted in wireframe to avoid ghost duplicates) */}
        <Show when={!isWire()}>
          <g
            class="fish-layer-far-fins"
            transform={`rotate(${(tailSwingDeg() * 0.7).toFixed(2)} ${geometry().tailPivot.x} ${geometry().tailPivot.y})`}
          >
            {geometry().farFins.map((layer) => (
              <path
                d={layer.d}
                fill={resolveLayerFill(layer.fillMode, palette(), false)}
                stroke={inkStroke()}
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            ))}
          </g>
        </Show>

        {/* 2. Near-side tail & dorsal fins behind body collar */}
        <g
          class="fish-layer-back-near-fins"
          mask={isWire() ? `url(#${backMaskId})` : undefined}
          transform={`rotate(${tailSwingDeg().toFixed(2)} ${geometry().tailPivot.x} ${geometry().tailPivot.y})`}
        >
          {geometry().backNearFins.map((layer) => (
            <path
              d={layer.d}
              fill={resolveLayerFill(layer.fillMode, palette(), isWire())}
              stroke={inkStroke()}
              stroke-width={isWire() ? "2.15" : "2.25"}
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          ))}
        </g>

        {/* 3. 2.5D Extruded thickness walls (sketch3d) or interior 3D dashed cross-section ribs (wireframe) */}
        <Show
          when={!isWire()}
          fallback={
            <g class="fish-layer-wire-extrude fish-layer-wire-ribs" clip-path={`url(#${bodyClipId})`}>
              {geometry().wireRibs.map((d, idx) => (
                <path
                  d={d}
                  fill="none"
                  stroke={inkStroke()}
                  stroke-width="1.15"
                  stroke-dasharray={idx === 2 ? "2 2.4" : "2.6 2.2"}
                  stroke-linecap="round"
                  opacity={idx === 2 ? "0.45" : "0.62"}
                />
              ))}
            </g>
          }
        >
          <g class="fish-layer-extrude-walls">
            {geometry().extrudeWalls.map((d) => (
              <path
                d={d}
                fill={palette().extrude}
                stroke={inkStroke()}
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            ))}
          </g>
        </Show>

        {/* 4. Main foreground body contour + surface patches + watercolor highlight */}
        <g class="fish-layer-body">
          <path
            d={geometry().body}
            fill={isWire() ? "none" : palette().fill}
            stroke={inkStroke()}
            stroke-width={isWire() ? "2.4" : "2.55"}
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <Show when={!isWire() && geometry().bodyPatches}>
            {geometry().bodyPatches?.map((patch) => (
              <path d={patch.d} fill={resolveLayerFill(patch.fillMode, palette(), false)} stroke="none" />
            ))}
          </Show>
          <Show when={!isWire()}>
            <path d={geometry().bodyHighlight} fill={palette().wash} fill-opacity="0.72" />
            <path
              class="fish-detail-stroke"
              d={geometry().sketchPass}
              fill="none"
              stroke={inkStroke()}
              stroke-width="0.9"
              stroke-linecap="round"
              opacity="0.42"
            />
          </Show>
        </g>

        {/* 5. Pencil shading hatches on 2.5D depth faces */}
        <Show when={!isWire()}>
          <g class="fish-layer-hatching">
            {geometry().hatchTicks.map((d, idx) => (
              <path
                class={idx >= 3 ? "fish-detail-stroke" : undefined}
                d={d}
                fill="none"
                stroke={inkStroke()}
                stroke-width="1.2"
                stroke-linecap="round"
                opacity="0.78"
              />
            ))}
          </g>
        </Show>

        {/* 6. Surface marks (gills, mouth, stripes, lantern stalk, blowhole spout) */}
        <g class="fish-layer-marks">
          {geometry().coreMarks.map((d) => (
            <path
              d={d}
              fill="none"
              stroke={inkStroke()}
              stroke-width="1.55"
              stroke-linecap="round"
              stroke-linejoin="round"
              opacity={isWire() ? "0.88" : "0.92"}
            />
          ))}
          {geometry().detailMarks.map((d) => (
            <path
              class="fish-detail-stroke"
              d={d}
              fill="none"
              stroke={inkStroke()}
              stroke-width="1.05"
              stroke-linecap="round"
              opacity={isWire() ? "0.52" : "0.62"}
            />
          ))}
        </g>

        {/* 7. 3/4 Perspective Twin Eyes */}
        <g
          class="fish-layer-eyes"
          transform={`translate(${pointerOffset().x.toFixed(2)} ${pointerOffset().y.toFixed(2)})`}
        >
          {renderExpressionEyes(
            props.expression,
            geometry().eyes,
            isWire(),
            inkStroke(),
            props.eyeScale ?? 1,
            props.mood,
            props.state,
          )}
        </g>

        {/* 8. Foreground Pectoral Fin */}
        <g
          class="fish-layer-front-fins"
          transform={`rotate(${finSwingDeg().toFixed(2)} ${geometry().finPivot.x} ${geometry().finPivot.y})`}
        >
          {geometry().frontNearFins.map((layer) => (
            <path
              d={layer.d}
              fill={resolveLayerFill(layer.fillMode, palette(), isWire())}
              stroke={inkStroke()}
              stroke-width={isWire() ? "2.1" : "2.25"}
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          ))}
        </g>

        {/* 9. Dynamic Mood Overlays (working bubbles / waiting bubble / sleep Zs) */}
        <Show when={showBubbles()}>
          <g
            class="fish-layer-bubbles"
            transform={`translate(0 ${(-bubbleLift()).toFixed(2)})`}
            fill={isWire() ? "none" : "rgba(255,255,255,0.45)"}
            stroke={moodInk()}
            stroke-width="1.45"
            stroke-linecap="round"
          >
            <circle cx={geometry().bubbleOrigin.x + 2} cy={geometry().bubbleOrigin.y - 3} r="2.1" />
            <circle cx={geometry().bubbleOrigin.x + 5} cy={geometry().bubbleOrigin.y - 11.5} r="3.0" />
            <circle cx={geometry().bubbleOrigin.x + 1} cy={geometry().bubbleOrigin.y - 20} r="1.55" />
          </g>
        </Show>

        <Show when={showWaitBubble()}>
          <g
            class="fish-layer-wait"
            fill={isWire() ? "none" : "rgba(255,255,255,0.5)"}
            stroke={moodInk()}
            stroke-width="1.5"
            stroke-linecap="round"
          >
            <circle cx={geometry().bubbleOrigin.x + 3.5} cy={geometry().bubbleOrigin.y - 10} r="2.8" />
            <circle cx={geometry().bubbleOrigin.x + 1} cy={geometry().bubbleOrigin.y - 3.5} r="1.4" />
          </g>
        </Show>

        <Show when={showSleepZ()}>
          <g
            class="fish-layer-sleep"
            fill="none"
            stroke={moodInk()}
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            opacity="0.88"
          >
            <path d="M 84 27 L 89.5 27 L 84.2 32.5 L 90 32.5" />
            <path d="M 90 19.5 L 94 19.5 L 90.2 23.5 L 94.3 23.5" stroke-width="1.25" />
          </g>
        </Show>
      </g>
    </svg>
  );
}
