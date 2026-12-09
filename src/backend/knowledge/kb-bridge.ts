import type { ConversationMessage } from "@crewbot/contracts/ipc";
import type { MountedKnowledgeBaseHint } from "@crewbot/contracts/knowledge";
import {
  hasAnyKnowledgeAccess,
  KB_PERM_SEARCH,
  resolveEffectiveKbIds,
  resolveMountedKnowledgeBases,
  type TurnKnowledgeScope,
} from "./kb-acl";
import { TurnCitationPool, verifyCitations } from "./kb-citation-verifier";
import type { KbDatabase } from "./kb-db";
import { executeKbTool, type KbSearchExecutor, type KbToolResult } from "./kb-tools";

export interface KnowledgeAgentBridge {
  hasKnowledgeAccess(scope: TurnKnowledgeScope): boolean;
  getMountedKnowledgeBases(scope: TurnKnowledgeScope): MountedKnowledgeBaseHint[];
  executeTool(toolName: string, rawArgs: unknown, scope: TurnKnowledgeScope, turnKey: string): Promise<KbToolResult>;
  verifyTurnMessages(scope: TurnKnowledgeScope, turnKey: string, messages: ConversationMessage[]): Set<string>;
  clearTurnPool(turnKey: string): void;
}

export interface CreateKnowledgeAgentBridgeOptions {
  /** Optional async hybrid search executor (e.g. routed to `knowledge-host` or `searchKnowledgeHybrid`). */
  searchFn?: KbSearchExecutor | undefined;
}

export function createKnowledgeAgentBridge(
  kbDb: KbDatabase,
  options?: CreateKnowledgeAgentBridgeOptions,
): KnowledgeAgentBridge {
  const turnPools = new Map<string, TurnCitationPool>();

  const getPool = (turnKey: string): TurnCitationPool => {
    let pool = turnPools.get(turnKey);
    if (!pool) {
      pool = new TurnCitationPool();
      turnPools.set(turnKey, pool);
    }
    return pool;
  };

  return {
    hasKnowledgeAccess(scope) {
      return hasAnyKnowledgeAccess(kbDb, scope);
    },

    getMountedKnowledgeBases(scope) {
      return resolveMountedKnowledgeBases(kbDb, scope);
    },

    executeTool(toolName, rawArgs, scope, turnKey) {
      return executeKbTool(toolName, rawArgs, {
        kbDb,
        scope,
        citationPool: getPool(turnKey),
        ...(options?.searchFn ? { searchFn: options.searchFn } : {}),
      });
    },

    verifyTurnMessages(scope, turnKey, messages) {
      const changed = new Set<string>();
      const pool = turnPools.get(turnKey) ?? new TurnCitationPool();
      const allowedKbIds = new Set(resolveEffectiveKbIds(kbDb, scope, KB_PERM_SEARCH));

      for (const message of messages) {
        if (message.author !== "assistant") continue;
        if (!/\[cite:\s*[a-zA-Z0-9_-]+\s*\]/.test(message.text) && !message.citations?.length) continue;

        const verified = verifyCitations(message.text, pool, {
          kbDb,
          botId: scope.botId,
          channelId: scope.channelId ?? scope.restrictedChannelIds[0] ?? null,
          allowedKbIds,
        });

        const nextCitations = verified.citations.length > 0 ? verified.citations : undefined;
        if (
          verified.text !== message.text ||
          JSON.stringify(message.citations ?? null) !== JSON.stringify(nextCitations ?? null)
        ) {
          message.text = verified.text;
          message.citations = nextCitations;
          changed.add(message.id);
        }
      }
      return changed;
    },

    clearTurnPool(turnKey) {
      turnPools.delete(turnKey);
    },
  };
}
