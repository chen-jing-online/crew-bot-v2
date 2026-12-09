import type { AppLogoVariant } from "@crewbot/brand";
import { StickAppLogo } from "@crewbot/ui/features/agents/stick/StickAppLogo";
import { useText } from "@crewbot/ui/text";
import { Show } from "solid-js";
import type { OnboardingAvatarVariant } from "./onboarding-avatars";

interface FirstRunLaunchProps {
  /** Kept for caller compatibility. */
  team: readonly OnboardingAvatarVariant[];
  /** Kept for caller compatibility; renders monochrome 48px app mark. */
  variant: AppLogoVariant;
  /** The free models are still downloading. Otherwise crewbot is opening. */
  downloading: boolean;
  /** The download in percent, or null when it reports none. */
  progress: number | null;
}

/**
 * Quiet full-canvas splash while first run finishes downloading or saving (G1): centered 48px
 * monochrome app mark breathing gently + optional progress bar + 14px secondary status label.
 */
export function FirstRunLaunch(props: FirstRunLaunchProps) {
  const { t } = useText();
  const label = () => (props.downloading ? t("onboarding.launch.downloading") : t("onboarding.opening"));
  const percent = () =>
    props.downloading && props.progress !== null ? Math.min(100, Math.max(0, props.progress)) : null;

  return (
    <div class="first-run-launch" data-variant={props.variant}>
      <div class="first-run-launch-stage">
        <StickAppLogo variant={props.variant} class="first-run-launch-logo" />
        <Show when={percent() !== null}>
          <div
            class="first-run-launch-progress"
            role="progressbar"
            aria-label={label()}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent() ?? undefined}
            style={{ "--first-run-launch-percent": `${percent() ?? 0}%` }}
          >
            <span class="first-run-launch-bar" />
          </div>
        </Show>
        <p class="first-run-launch-label" role="status">
          {label()}
        </p>
      </div>
    </div>
  );
}
