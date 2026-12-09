import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/menu";

export const messages = {
  // The native application menu. Electron localizes its own `role:` entries from the operating
  // system, so only the custom items are here.
  "menu.stopAllAgents": "停止所有助手",
  "menu.checkForUpdates": "检查更新…",
  "menu.preferences": "设置…",
  "menu.actualSize": "实际大小",
  "menu.zoomIn": "放大",
  "menu.zoomOut": "缩小",
  "menu.copyLink": "复制链接",
  "menu.copyImage": "复制图片",
  "menu.quit": "退出 crew bot",
  "menu.quitConfirmTitle": "退出 crew bot？",
  "menu.quitConfirmBody": "在你再次打开 crew bot 之前，助手和自动化任务会停止。",
  "menu.quitConfirm": "退出",
  "menu.quitHint": "按住 ⌘Q 或按两次以退出",
  "menu.closeWorkingTitle": { other: "{count} 个智能体仍在工作" },
  "menu.closeWorkingBody":
    "退出 crew bot 后，智能体会停止。请让它继续运行，以便它们完成工作。要再次显示窗口，请打开 crew bot。",
  "menu.closeKeepRunning": "继续运行",
  "menu.trayOpen": "打开 crew bot",
  "menu.trayQuit": "退出 crew bot",
  "menu.trayTooltip": "crew bot",
  "menu.undo": "撤销",
  "menu.redo": "重做",
  "menu.cut": "剪切",
  "menu.copy": "复制",
  "menu.paste": "粘贴",
  "menu.pasteAndMatchStyle": "粘贴并匹配样式",
  "menu.delete": "删除",
  "menu.selectAll": "全选",
  "menu.appMenu": "应用菜单",
  "menu.file": "文件",
  "menu.edit": "编辑",
  "menu.view": "视图",
  "menu.help": "帮助",
} as const satisfies PartialTranslation<typeof source>;
