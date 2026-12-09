import { defineMessages } from "../../../message";

export const messages = defineMessages("status.messaging", {
  // Text that crew bot posts in a Slack conversation. Slack users read it. It names no agent: in
  // Slack, every answer comes from crew bot.
  "status.messaging.working": "Working on it…",
  "status.messaging.queued": "Waiting: crew bot is working on another request. The answer comes here.",
  "status.messaging.busy": "Too many requests are waiting. Try again later.",
  "status.messaging.failed": "crew bot could not finish this request. The crew bot host has the details.",
  "status.messaging.noAnswer": "crew bot finished without a written answer.",
  "status.messaging.noAgent": "No agent can answer here yet. Add the Slack Orchestrator in crew bot.",
  "status.messaging.delegated": "A teammate is working on it. The answer comes here.",
  "status.messaging.stopped": "Stopped.",
  "status.messaging.stop": "Stop",
  "status.messaging.approvalTitle": "crew bot asks for approval to continue.",
  "status.messaging.approvalCommand": "Run a command",
  "status.messaging.approvalFileChange": "Change files",
  "status.messaging.approvalPermissions": "Get more permissions",
  "status.messaging.approve": "Approve",
  "status.messaging.deny": "Deny",
  "status.messaging.approvedBy": "Approved by {user}.",
  "status.messaging.deniedBy": "Denied by {user}.",
  "status.messaging.answeredOnHost": "Answered on the crew bot host.",
  "status.messaging.requestInactive": "This request is no longer active.",
  "status.messaging.onlyRequester": "Only {user} can do this. The crew bot host can also answer.",
  "status.messaging.hostOnly": "Only the crew bot host can answer this request.",
  "status.messaging.filesSkipped": "Some files were not sent: {names}.",
  // The sidebar section that crew bot puts the Slack Orchestrator in. The user can rename it.
  "status.messaging.integrationsSection": "Integrations",
  "status.messaging.approvalMenu": "Reply 1 to approve or 2 to deny.",
  "status.messaging.stopMenu": "Reply stop to stop.",
  "status.messaging.feishuOrchestratorName": "Feishu Orchestrator",
  "status.messaging.feishuOrchestratorTitle": "Answers in Feishu and asks the team",
  "status.messaging.feishuDirectChat": "Direct chat",
  "status.messaging.dingtalkOrchestratorName": "DingTalk Orchestrator",
  "status.messaging.dingtalkOrchestratorTitle": "Answers in DingTalk and asks the team",
  // {id} is the app's Client ID.
  "status.messaging.dingtalkAppName": "DingTalk app {id}",
  "status.messaging.wecomOrchestratorName": "WeCom Orchestrator",
  "status.messaging.wecomOrchestratorTitle": "Answers in WeCom and asks the team",
  // {id} is the start of the robot's Bot ID.
  "status.messaging.wecomRobotName": "WeCom robot {id}",
  "status.messaging.qqOrchestratorName": "QQ Orchestrator",
  "status.messaging.qqOrchestratorTitle": "Answers in QQ and asks the team",
  // {id} is the robot's AppID.
  "status.messaging.qqRobotName": "QQ robot {id}",
});
