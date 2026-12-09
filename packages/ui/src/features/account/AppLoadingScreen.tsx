import type { AppLogoVariant } from "@crewbot/brand";
import { createEffect, createSignal } from "solid-js";
import { useText } from "../../text";
import { StickAppLogo } from "../agents/stick/StickAppLogo";

export interface AppLoadingScreenProps {
  /** When true, heavy views mount and the screen exits immediately via `onExited`. */
  ready?: boolean | undefined;
  onExited?: (() => void) | undefined;
  /** Called once as soon as `ready` becomes true so the workspace can mount. */
  onMountViews?: (() => void) | undefined;
  /** Kept for caller compatibility; always renders the quiet monochrome logo + status line. */
  scene?: "pile" | "thinking";
  /** Kept for caller compatibility. */
  seed?: number;
  /** Accessible status label when `title` is not set. */
  label?: string;
  /** Status line rendered beneath the 48px app mark. */
  title?: string;
  /** Logo variant kept for caller compatibility. */
  variant?: AppLogoVariant | undefined;
  /** Kept for caller compatibility. */
  quickExit?: boolean;
  /** Kept for caller compatibility. */
  immediate?: boolean;
}

/**
 * Quiet full-canvas workspace-transition loading screen (G1): centered 48px monochrome
 * app mark with a single 14px secondary status line below.
 */
export function AppLoadingScreen(props: AppLoadingScreenProps) {
  const { t } = useText();
  const [exiting, setExiting] = createSignal(false);
  let viewsMounted = false;
  let finished = false;

  const statusText = () => props.title ?? props.label ?? t("webClient.loading");

  function mountViews(): void {
    if (viewsMounted) return;
    viewsMounted = true;
    props.onMountViews?.();
  }

  function finishExit(): void {
    if (finished) return;
    finished = true;
    mountViews();
    props.onExited?.();
  }

  createEffect(
    () => Boolean(props.ready),
    (ready) => {
      if (!ready) return;
      mountViews();
      setExiting(true);
      queueMicrotask(finishExit);
    },
  );

  return (
    <main
      class="app-loading"
      data-phase={exiting() ? "fade" : "loading"}
      role="status"
      aria-live="polite"
      aria-busy={props.ready ? "false" : "true"}
      aria-label={statusText()}
    >
      <div class="app-loading-stage">
        <StickAppLogo variant={props.variant ?? "production"} class="app-loading-logo" />
        <p class="app-loading-status">{statusText()}</p>
      </div>
    </main>
  );
}
