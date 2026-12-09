import type { AppTextKey } from "@crewbot/i18n";

export const EXPRESSION_FACE_IDS = [
  "smile",
  "laugh",
  "happy",
  "squint",
  "love",
  "wow",
  "angry",
  "worried",
  "dizzy",
  "money",
  "star",
  "wink",
  "cat",
  "meh",
  "kiss",
  "sleep",
] as const;

export type ExpressionFaceId = (typeof EXPRESSION_FACE_IDS)[number];

export interface ExpressionFace {
  readonly id: ExpressionFaceId;
  readonly labelKey: AppTextKey;
}

export const EXPRESSION_LABEL_KEYS = {
  smile: "agentSettings.avatar.expression.smile",
  laugh: "agentSettings.avatar.expression.laugh",
  happy: "agentSettings.avatar.expression.happy",
  squint: "agentSettings.avatar.expression.squint",
  love: "agentSettings.avatar.expression.love",
  wow: "agentSettings.avatar.expression.wow",
  angry: "agentSettings.avatar.expression.angry",
  worried: "agentSettings.avatar.expression.worried",
  dizzy: "agentSettings.avatar.expression.dizzy",
  money: "agentSettings.avatar.expression.money",
  star: "agentSettings.avatar.expression.star",
  wink: "agentSettings.avatar.expression.wink",
  cat: "agentSettings.avatar.expression.cat",
  meh: "agentSettings.avatar.expression.meh",
  kiss: "agentSettings.avatar.expression.kiss",
  sleep: "agentSettings.avatar.expression.sleep",
} as const satisfies Record<ExpressionFaceId, AppTextKey>;

export const EXPRESSION_FACES: readonly ExpressionFace[] = EXPRESSION_FACE_IDS.map((id) => ({
  id,
  labelKey: EXPRESSION_LABEL_KEYS[id],
}));

const FACE_BY_ID = new Map<string, ExpressionFace>(EXPRESSION_FACES.map((face) => [face.id, face]));

export function expressionFaceById(id: string): ExpressionFace | undefined {
  return FACE_BY_ID.get(id);
}
