import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/dialog";

export const messages = {
  "dialog.chooseAgentFolder": "为 {agent} 选择文件夹",
  "dialog.chooseAgentExclusion": "选择 {agent} 不得更改的文件夹",
  "dialog.chooseSkill": "选择技能文件夹或 ZIP",
  "dialog.filter.skillPackages": "技能包",
  "dialog.filter.images": "图片",
  "dialog.filter.supportedFiles": "支持的文件",
  "dialog.filter.attachment": "附件",
  "dialog.filter.zipArchive": "ZIP 压缩包",
  "dialog.filter.jsonDocument": "JSON 文档",
  "dialog.chooseVaultCsv": "选择密码导出文件",
  "dialog.filter.csv": "CSV 文件",
  "dialog.chooseExternalLinkApp": "选择浏览器",
  "dialog.filter.applications": "应用程序",
} as const satisfies PartialTranslation<typeof source>;
