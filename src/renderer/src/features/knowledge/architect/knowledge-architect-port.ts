import type { KnowledgeArchitectCalls } from "@crewbot/ui/features/knowledge/architect/architect-types";
import type { KnowledgePort } from "@crewbot/ui/features/knowledge/knowledge-port";

/**
 * Adapts a `KnowledgePort` into the narrow `KnowledgeArchitectCalls` contract when the host
 * permits mutations and advertises all required `knowledge-builder-v1` capabilities.
 */
export function createKnowledgeArchitectCalls(port: KnowledgePort): KnowledgeArchitectCalls | null {
  if (port.canManage === false) return null;
  const {
    scanSource,
    inspectEnv,
    builderSend,
    builderCancel,
    applyBuildPlan,
    getBuildRun,
    resumeBuildRun,
    cancelBuildRun,
    undoBuildRun,
    verifyBuild,
  } = port;

  if (
    !scanSource ||
    !inspectEnv ||
    !builderSend ||
    !builderCancel ||
    !applyBuildPlan ||
    !getBuildRun ||
    !resumeBuildRun ||
    !cancelBuildRun ||
    !undoBuildRun ||
    !verifyBuild
  ) {
    return null;
  }

  return {
    pickDirectory: port.pickDirectory,
    pickFiles: port.pickFiles,
    resolveDroppedPaths: port.resolveDroppedPaths,
    scanSource,
    inspectEnv,
    builderSend,
    builderCancel,
    applyBuildPlan,
    getBuildRun,
    resumeBuildRun,
    cancelBuildRun,
    undoBuildRun,
    verifyBuild,
    updateBaseDefaultOpen: (kbId, defaultOpen) => port.updateBase({ kbId, defaultOpen }),
    listChannelPolicies: () => (port.listChannelPolicies ? port.listChannelPolicies() : Promise.resolve([])),
    onBuilderEvent: (listener) => (port.onBuilderEvent ? port.onBuilderEvent(listener) : () => undefined),
    onBuildProgress: (listener) => (port.onBuildProgress ? port.onBuildProgress(listener) : () => undefined),
  };
}
