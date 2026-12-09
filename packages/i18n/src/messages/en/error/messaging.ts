import { defineMessages } from "../../../message";

export const messages = defineMessages("error.messaging", {
  // Errors of a Slack workspace connection, which the host sends.
  "error.messaging.notConnected": "This Slack workspace is not connected.",
  "error.messaging.feishuNotConnected": "No Feishu app is connected.",
  "error.messaging.feishuUnsupported": "This computer cannot connect to Feishu.",
  "error.messaging.dingtalkNotConnected": "No DingTalk app is connected.",
  "error.messaging.dingtalkUnsupported": "This computer cannot connect to DingTalk.",
  "error.messaging.wecomNotConnected": "No WeCom robot is connected.",
  "error.messaging.wecomUnsupported": "This computer cannot connect to WeCom.",
  "error.messaging.qqNotConnected": "No QQ robot is connected.",
  "error.messaging.qqUnsupported": "This computer cannot connect to QQ.",
  // The agent gets this when a connected workspace has too many saved facts.
  "error.messaging.memoryLimit": "A connected workspace can have up to {limit} memories. Delete one first.",
});
