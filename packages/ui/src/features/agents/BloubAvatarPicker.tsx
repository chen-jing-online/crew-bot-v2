import type { AvatarColor, AvatarHue } from "@crewbot/contracts/ipc";
import type { ExpressionId } from "@norbert_bodziony/bloub";
import { For, Show } from "solid-js";
import {
  AVATAR_COLOR_CHOICES,
  AVATAR_EXPRESSIONS,
  bloubAvatarProfile,
  isAvatarColorChoice,
  NEO_CHARM_AVATARS,
  PICKER_AVATAR_SILHOUETTES,
  PICKER_BASIC_SILHOUETTES,
  SMOOTH_ROUNDED_LABEL_KEYS,
  SMOOTH_ROUNDED_SILHOUETTES,
  type SupportedAvatarSilhouetteId,
} from "../../bloub-avatar";
import { Button, IconButton } from "../../button";
import { RotateCcw, Shuffle } from "../../icons";
import { useText } from "../../text";
import { cx } from "../../utils";
import { AgentAvatar } from "./AgentAvatarPrimitive";
import { avatarColorChoiceLabel } from "./avatar-hue-label";
import "./bloub-avatar-picker.css";

export interface BloubAvatarFace {
  shape: SupportedAvatarSilhouetteId;
  expression: ExpressionId;
}

export interface BloubAvatarPickerProps {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  hasCustomImage?: boolean;
  canReset?: boolean;
  disabled?: boolean;
  class?: string;
  onSelectShape: (shape: SupportedAvatarSilhouetteId) => void;
  onSelectExpression: (expression: ExpressionId) => void;
  onSelectColor: (hue: AvatarHue | null, color: AvatarColor | null) => void;
  onReset?: () => void;
  onRandom: () => void;
}

/** Picks a random curated picker shape (22 active silhouettes) and expression pair differing from `current`. */
export function randomFlatAvatarFace(current: BloubAvatarFace, random: () => number = Math.random): BloubAvatarFace {
  const shapeIndex = Math.floor(random() * PICKER_AVATAR_SILHOUETTES.length);
  const expressionIndex = Math.floor(random() * AVATAR_EXPRESSIONS.length);
  const nextShape = PICKER_AVATAR_SILHOUETTES[shapeIndex] ?? current.shape;
  const nextExpression = AVATAR_EXPRESSIONS[expressionIndex] ?? current.expression;
  if (nextShape === current.shape && nextExpression === current.expression) {
    return {
      shape:
        PICKER_AVATAR_SILHOUETTES[(shapeIndex + 1) % PICKER_AVATAR_SILHOUETTES.length] ??
        PICKER_AVATAR_SILHOUETTES[0] ??
        current.shape,
      expression:
        AVATAR_EXPRESSIONS[(expressionIndex + 1) % AVATAR_EXPRESSIONS.length] ??
        AVATAR_EXPRESSIONS[0] ??
        current.expression,
    };
  }
  return { shape: nextShape, expression: nextExpression };
}

/**
 * Vector avatar picker rendered inside `.avatar-editor` popovers.
 * Features the 8 "Neo-Charm · 东方吉物" mascots first, followed by 7 rounded classics and
 * 7 basic geometric shapes (22 silhouettes total), 16 eye expressions, and automatic + 17 palette colors.
 */
export function BloubAvatarPicker(props: BloubAvatarPickerProps) {
  const { t } = useText();
  const currentFace = () => bloubAvatarProfile(props.seed, props.hue, props.color);
  const automaticSelected = () => !props.hasCustomImage && props.hue === null && props.color === null;

  return (
    <div class={cx("bloub-avatar-picker", props.class)}>
      <div class="avatar-editor-heading">
        <span>{t("agentSettings.avatar.shape")}</span>
        <div class="avatar-editor-actions">
          <Show when={props.canReset && props.onReset}>
            <IconButton
              variant="outline"
              type="button"
              disabled={props.disabled}
              label={t("agentSettings.avatar.resetToId")}
              onClick={() => props.onReset?.()}
            >
              <RotateCcw aria-hidden="true" />
            </IconButton>
          </Show>
          <IconButton
            variant="outline"
            type="button"
            disabled={props.disabled}
            label={t("agentSettings.avatar.shuffle")}
            onClick={() => props.onRandom()}
          >
            <Shuffle aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      <fieldset class="bloub-avatar-shapes-fieldset" aria-label={t("agentSettings.avatar.shapes")}>
        <div class="bloub-avatar-group-label">{t("agentSettings.avatar.group.neoCharm")}</div>
        <fieldset
          class="avatar-face-grid bloub-avatar-charm-grid"
          aria-label={t("agentSettings.avatar.group.neoCharm")}
        >
          <For each={NEO_CHARM_AVATARS}>
            {(charm) => {
              const selected = () => !props.hasCustomImage && currentFace().shape === charm.id;
              const label = () => t(charm.labelKey);
              return (
                <Button
                  variant="ghost"
                  type="button"
                  class={["avatar-face-choice", { "avatar-choice-selected": selected() }]}
                  disabled={props.disabled}
                  title={label()}
                  aria-label={label()}
                  aria-pressed={selected() ? "true" : "false"}
                  data-cuelume-tap="select"
                  onClick={() => props.onSelectShape(charm.id)}
                >
                  <AgentAvatar
                    seed={props.seed}
                    hue={props.hue}
                    color={props.color}
                    shape={charm.id}
                    expression={currentFace().expression}
                    motion="idle"
                    autoPlayIdle={false}
                    transition="cut"
                  />
                </Button>
              );
            }}
          </For>
        </fieldset>

        <div class="bloub-avatar-group-label">{t("agentSettings.avatar.group.smooth")}</div>
        <fieldset class="avatar-face-grid bloub-avatar-smooth-grid" aria-label={t("agentSettings.avatar.group.smooth")}>
          <For each={SMOOTH_ROUNDED_SILHOUETTES}>
            {(shape) => {
              const selected = () => !props.hasCustomImage && currentFace().shape === shape;
              const label = () => t(SMOOTH_ROUNDED_LABEL_KEYS[shape]);
              return (
                <Button
                  variant="ghost"
                  type="button"
                  class={["avatar-face-choice", { "avatar-choice-selected": selected() }]}
                  disabled={props.disabled}
                  title={label()}
                  aria-label={label()}
                  aria-pressed={selected() ? "true" : "false"}
                  data-cuelume-tap="select"
                  onClick={() => props.onSelectShape(shape)}
                >
                  <AgentAvatar
                    seed={props.seed}
                    hue={props.hue}
                    color={props.color}
                    shape={shape}
                    expression={currentFace().expression}
                    motion="idle"
                    autoPlayIdle={false}
                    transition="cut"
                  />
                </Button>
              );
            }}
          </For>
        </fieldset>

        <div class="bloub-avatar-group-label">{t("agentSettings.avatar.group.basic")}</div>
        <fieldset class="avatar-face-grid bloub-avatar-basic-grid" aria-label={t("agentSettings.avatar.group.basic")}>
          <For each={PICKER_BASIC_SILHOUETTES}>
            {(shape, index) => {
              const selected = () => !props.hasCustomImage && currentFace().shape === shape;
              return (
                <Button
                  variant="ghost"
                  type="button"
                  class={["avatar-face-choice", { "avatar-choice-selected": selected() }]}
                  disabled={props.disabled}
                  aria-label={t("agentSettings.avatar.shapeOption", { number: index() + 1 })}
                  aria-pressed={selected() ? "true" : "false"}
                  data-cuelume-tap="select"
                  onClick={() => props.onSelectShape(shape)}
                >
                  <AgentAvatar
                    seed={props.seed}
                    hue={props.hue}
                    color={props.color}
                    shape={shape}
                    expression={currentFace().expression}
                    motion="idle"
                    autoPlayIdle={false}
                    transition="cut"
                  />
                </Button>
              );
            }}
          </For>
        </fieldset>
      </fieldset>

      <div class="avatar-editor-divider" />

      <div class="avatar-editor-heading">
        <span>{t("agentSettings.avatar.eyes")}</span>
      </div>

      <fieldset class="avatar-face-grid bloub-avatar-eyes-grid" aria-label={t("agentSettings.avatar.eyesLabel")}>
        <For each={AVATAR_EXPRESSIONS}>
          {(expression, index) => {
            const selected = () => !props.hasCustomImage && currentFace().expression === expression;
            return (
              <Button
                variant="ghost"
                type="button"
                class={["avatar-face-choice", { "avatar-choice-selected": selected() }]}
                disabled={props.disabled}
                aria-label={t("agentSettings.avatar.eyesOption", { number: index() + 1 })}
                aria-pressed={selected() ? "true" : "false"}
                data-cuelume-tap="select"
                onClick={() => props.onSelectExpression(expression)}
              >
                <AgentAvatar
                  seed={props.seed}
                  hue={props.hue}
                  color={props.color}
                  shape={currentFace().shape}
                  expression={expression}
                  motion="idle"
                  autoPlayIdle={false}
                  transition="cut"
                />
              </Button>
            );
          }}
        </For>
      </fieldset>

      <div class="avatar-editor-divider" />

      <div class="avatar-editor-heading">
        <span>{t("agentSettings.avatar.color")}</span>
      </div>

      <fieldset class="avatar-color-grid" aria-label={t("agentSettings.avatar.colorLabel")}>
        <Button
          variant="ghost"
          type="button"
          class={["avatar-color-choice", { "avatar-choice-selected": automaticSelected() }]}
          disabled={props.disabled}
          aria-label={t("agentSettings.avatar.autoColor")}
          aria-pressed={automaticSelected() ? "true" : "false"}
          data-cuelume-tap="select"
          onClick={() => props.onSelectColor(null, null)}
        >
          <span class="avatar-color-swatch bloub-avatar-swatch-auto">{t("agentSettings.avatar.autoInitial")}</span>
        </Button>
        <For each={AVATAR_COLOR_CHOICES}>
          {(option) => {
            const selected = () => !props.hasCustomImage && isAvatarColorChoice(option, props.hue, props.color);
            return (
              <Button
                variant="ghost"
                type="button"
                class={["avatar-color-choice", { "avatar-choice-selected": selected() }]}
                disabled={props.disabled}
                aria-label={t("agentSettings.avatar.hueColor", { hue: t(avatarColorChoiceLabel(option)) })}
                aria-pressed={selected() ? "true" : "false"}
                data-cuelume-tap="select"
                onClick={() => props.onSelectColor(option.hue, option.color)}
              >
                <span class="avatar-color-swatch" style={{ background: option.swatch }} />
              </Button>
            );
          }}
        </For>
      </fieldset>
    </div>
  );
}
