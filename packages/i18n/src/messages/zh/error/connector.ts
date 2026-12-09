import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  // The built-in GitHub connection: the device flow, the token refresh and the stored file.
  "error.connector.githubUnavailable": "该版本的 crew bot 不包含 GitHub App。",
  "error.connector.githubDenied": "GitHub 登录被拒绝。",
  "error.connector.githubCodeExpired": "GitHub 验证码已过期，请重新连接 GitHub。",
  "error.connector.githubDeviceFlowDisabled": "该 GitHub App 不允许使用设备码登录。",
  "error.connector.githubClientUnknown": "GitHub 不认识该 GitHub App 的客户端 ID。",
  "error.connector.githubUnexpected": "GitHub 返回了意外的响应：{detail}",
  "error.connector.githubUnreachable": "crew bot 无法连接 GitHub：{detail}",
  "error.connector.githubExpired": "GitHub 连接已过期，请重新连接 GitHub。",
  "error.connector.githubFileUnreadable": "GitHub 连接文件无法读取。",
  "error.connector.githubFileTooLarge": "GitHub 连接文件过大。",
} as const satisfies PartialTranslation<typeof source>;
