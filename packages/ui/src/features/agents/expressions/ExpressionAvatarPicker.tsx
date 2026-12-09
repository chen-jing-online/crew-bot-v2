import { createSignal, For } from "solid-js";
import { Button } from "../../../button";
import { useText } from "../../../text";
import { cx } from "../../../utils";
import { ExpressionAvatarSvg } from "./ExpressionAvatarSvg";
import { EXPRESSION_FACES, type ExpressionFace, type ExpressionFaceId } from "./expression-faces";
import "./expression-avatar-picker.css";

/** Each grid cell renders the expression avatar at the 48px canonical tier. */
const PICKER_FACE_SIZE = 48;

export interface ExpressionAvatarPickerProps {
  /** Currently selected expression ID, or null when a custom uploaded photo is active. */
  selectedId: ExpressionFaceId | null;
  onSelect: (face: ExpressionFace) => void;
  disabled?: boolean;
  class?: string;
}

/**
 * Six-column expression grid (C16) rendering all 16 flat line-art expressions at 48px with hover
 * animation previews and neutral `bg-selected` active highlighting.
 */
export function ExpressionAvatarPicker(props: ExpressionAvatarPickerProps) {
  const { t } = useText();
  const [hoveredId, setHoveredId] = createSignal<ExpressionFaceId | null>(null);

  return (
    <div class={cx("expression-avatar-picker", props.class)}>
      <For each={EXPRESSION_FACES}>
        {(face) => {
          const label = () => t(face.labelKey);
          const selected = () => props.selectedId === face.id;
          return (
            <Button
              variant="ghost"
              type="button"
              class={["expression-avatar-choice", { "expression-avatar-selected": selected() }]}
              disabled={props.disabled}
              aria-label={label()}
              aria-pressed={selected() ? "true" : "false"}
              title={label()}
              data-cuelume-tap="select"
              onPointerEnter={() => setHoveredId(face.id)}
              onPointerLeave={() => {
                if (hoveredId() === face.id) setHoveredId(null);
              }}
              onClick={() => props.onSelect(face)}
            >
              <ExpressionAvatarSvg
                face={face}
                size={PICKER_FACE_SIZE}
                hovered={hoveredId() === face.id}
                class="expression-avatar-picker-glyph"
              />
            </Button>
          );
        }}
      </For>
    </div>
  );
}
