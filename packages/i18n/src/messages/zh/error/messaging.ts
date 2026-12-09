import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/messaging";

export const messages = {
  // Errors of a Slack workspace connection, which the host sends.
  "error.messaging.notConnected": "该 Slack 工作区未连接。",
  "error.messaging.feishuNotConnected": "还没有连接飞书应用。",
  "error.messaging.feishuUnsupported": "这台电脑无法连接飞书。",
  "error.messaging.dingtalkNotConnected": "还没有连接钉钉应用。",
  "error.messaging.dingtalkUnsupported": "这台电脑无法连接钉钉。",
  "error.messaging.wecomNotConnected": "还没有连接企业微信机器人。",
  "error.messaging.wecomUnsupported": "这台电脑无法连接企业微信。",
  "error.messaging.qqNotConnected": "还没有连接 QQ 机器人。",
  "error.messaging.qqUnsupported": "这台电脑无法连接 QQ。",
  // The agent gets this when a connected workspace has too many saved facts.
  "error.messaging.memoryLimit": "一个已连接的工作区最多可有 {limit} 条记忆，请先删除一条。",
} as const satisfies PartialTranslation<typeof source>;
