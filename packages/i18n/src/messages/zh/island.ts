import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/island";

export const messages = {
  "island.action.takeOver": "接管",
  "island.action.dismiss": "关闭",
  "island.reply.placeholder": "回复 {name}",
} as const satisfies PartialTranslation<typeof source>;
