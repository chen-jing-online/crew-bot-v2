import { join } from "node:path";
import { utilityProcess } from "electron";
import type { KnowledgeHostHandle } from "../backend/knowledge/knowledge-host-supervisor";

export function forkKnowledgeHostProcess(env?: NodeJS.ProcessEnv): KnowledgeHostHandle {
  const child = utilityProcess.fork(join(__dirname, "knowledge-host.js"), [], {
    serviceName: "crew bot knowledge",
    stdio: "pipe",
    env: env ?? process.env,
  });

  return {
    postMessage(message) {
      child.postMessage(message);
    },
    onMessage(listener) {
      child.on("message", listener);
    },
    onExit(listener) {
      child.on("exit", listener);
    },
    kill() {
      child.kill();
    },
  };
}
