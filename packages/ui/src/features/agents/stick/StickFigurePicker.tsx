import { For, Show } from "solid-js";
import { Button } from "../../../button";
import { useText } from "../../../text";
import { StickFigureSvg } from "./StickFigureSvg";
import { STICK_FIGURES } from "./stick-figures";
import { STICK_CATEGORIES, type StickFigure } from "./stick-schema";
import "./stick-figure-picker.css";

/** The size of each figure in the grid. */
const CELL_SIZE = 64;

type StickCategory = (typeof STICK_CATEGORIES)[number];

const CATEGORY_LABELS = {
  daily: "agentSettings.avatar.category.daily",
  work: "agentSettings.avatar.category.work",
  music: "agentSettings.avatar.category.music",
  sport: "agentSettings.avatar.category.sport",
  outdoor: "agentSettings.avatar.category.outdoor",
  yoga: "agentSettings.avatar.category.yoga",
} as const satisfies Record<StickCategory, string>;

/** Kept referenced while agent onboarding and settings use the expression picker. */
export const STICK_PICKER_HEADER_KEYS = ["agentSettings.avatar.figures", "agentSettings.avatar.randomFigure"] as const;

export interface StickFigurePickerProps {
  /** The figure the agent shows now, or null when it shows an uploaded image. */
  selectedId: string | null;
  onSelect: (figure: StickFigure) => void;
  disabled?: boolean;
  class?: string;
}

/**
 * Every registered stick figure in groups by category, each at rest at 64px; a hover plays one of
 * its actions through the shared scheduler, which lets one figure at a time act by itself. A group
 * with no figure does not show. The registry decides the figures, so a new figure needs no change here.
 */
export function StickFigurePicker(props: StickFigurePickerProps) {
  const { t, locale } = useText();
  const groups = () =>
    STICK_CATEGORIES.map((category) => ({
      category,
      figures: STICK_FIGURES.filter((figure) => figure.category === category),
    })).filter((group) => group.figures.length > 0);
  const figureName = (figure: StickFigure) => (locale().startsWith("zh") ? figure.name.zh : figure.name.en);

  return (
    <div class={["stick-figure-picker", props.class]}>
      <For each={groups()}>
        {(group) => (
          <fieldset class="stick-figure-picker-group" disabled={props.disabled}>
            <legend>{t(CATEGORY_LABELS[group.category])}</legend>
            <div class="stick-figure-picker-grid">
              <For each={group.figures}>
                {(figure) => (
                  <Button
                    variant="ghost"
                    type="button"
                    class={[
                      "stick-figure-picker-choice",
                      { "stick-figure-picker-selected": props.selectedId === figure.id },
                    ]}
                    aria-label={figureName(figure)}
                    aria-pressed={props.selectedId === figure.id ? "true" : "false"}
                    title={figureName(figure)}
                    data-cuelume-tap="select"
                    onClick={() => props.onSelect(figure)}
                  >
                    <StickFigureSvg figure={figure} size={CELL_SIZE} interactive />
                  </Button>
                )}
              </For>
            </div>
          </fieldset>
        )}
      </For>
      <Show when={groups().length === 0}>
        <p class="stick-figure-picker-empty">{t("agentSettings.avatar.figuresEmpty")}</p>
      </Show>
    </div>
  );
}
