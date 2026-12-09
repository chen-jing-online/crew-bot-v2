import type { ChannelPolicyMode, ChannelType, MountedKnowledgeBaseHint } from "@crewbot/contracts/knowledge";
import type { KbDatabase } from "./kb-db";

export const KB_PERM_SEARCH = 1;
export const KB_PERM_READ_SECTION = 2;

export const KB_HINT_MAX_NAME_CHARS = 80;
export const KB_HINT_MAX_DESCRIPTION_CHARS = 240;

export interface TurnKnowledgeScope {
  botId: string;
  channelId: string | null;
  channelType: ChannelType | null;
  restrictedChannelIds: readonly string[];
  /**
   * Explicit per-turn KB selection:
   * - `undefined` or `null`: inherit default policy `(default_open ∪ botBound) ∩ channelAllowed`
   * - `[]`: explicitly disable all knowledge bases for this turn
   * - non-empty array: intersect with `aclCeiling`
   */
  turnSelectedKbIds?: readonly string[] | null | undefined;
}

const VALID_CHANNEL_TYPES = new Set<ChannelType>([
  "desktop_channel",
  "feishu_group",
  "feishu_p2p",
  "dingtalk_group",
  "wecom_group",
  "qq_group",
]);

const KNOWN_KB_EXTERNAL_PLATFORMS = new Set(["feishu", "dingtalk", "wecom", "qq"]);

export function isExternalChannelType(channelType: ChannelType | string | null | undefined): boolean {
  return (
    channelType === "feishu_group" ||
    channelType === "feishu_p2p" ||
    channelType === "dingtalk_group" ||
    channelType === "wecom_group" ||
    channelType === "qq_group"
  );
}

/** Infer ChannelType safely from canonical channelId prefixes, or null if unknown. */
export function inferChannelTypeFromId(channelId: string): ChannelType | null {
  if (channelId.startsWith("desktop_channel:")) return "desktop_channel";
  if (channelId.startsWith("feishu_p2p:") || channelId.includes(":p2p:")) return "feishu_p2p";
  if (channelId.startsWith("feishu:") || channelId.startsWith("feishu_group:")) return "feishu_group";
  if (channelId.startsWith("dingtalk:") || channelId.startsWith("dingtalk_group:")) return "dingtalk_group";
  if (channelId.startsWith("wecom:") || channelId.startsWith("wecom_group:")) return "wecom_group";
  if (channelId.startsWith("qq:") || channelId.startsWith("qq_group:")) return "qq_group";
  return null;
}

export function normalizeChannelId(providerOrType: string, rawId: string): string {
  const trimmed = rawId.trim();
  if (!trimmed) return "";
  if (trimmed.includes(":")) return trimmed;
  return `${providerOrType}:${trimmed}`;
}

/**
 * Resolves a stable canonical external channel ID from messaging connection metadata.
 * Known IM platforms resolve directly so pre-turn checks match configured `RESTRICT_ALLOWLIST`
 * policies, while unknown platforms stay Fail-Closed under `messaging:...`.
 */
export function resolveExternalMessagingChannelId(params: {
  platform: string | null | undefined;
  isDirect: boolean;
  connectionId: string;
  platformChannelId: string;
  existingRestrictedIds?: readonly string[] | undefined;
}): string {
  if (params.platform && KNOWN_KB_EXTERNAL_PLATFORMS.has(params.platform)) {
    if (params.platform === "feishu" && params.isDirect) {
      return `feishu_p2p:${params.platformChannelId}`;
    }
    return `${params.platform}:${params.platformChannelId}`;
  }
  const fromRestricted = params.existingRestrictedIds?.find(
    (id) => id.endsWith(`:${params.platformChannelId}`) && inferChannelTypeFromId(id) !== null,
  );
  if (fromRestricted) return fromRestricted;
  return `messaging:${params.connectionId}:${params.platformChannelId}`;
}

/** Monotonic union helper: existing tainted channels plus any new active/restricted channels, never shrinks. */
export function mergeRestrictedChannelIds(
  existing: readonly string[] | undefined,
  ...additions: Array<string | readonly string[] | null | undefined>
): string[] {
  const merged = new Set<string>();
  if (existing) {
    for (const id of existing) {
      const trimmed = id?.trim();
      if (trimmed) merged.add(trimmed);
    }
  }
  for (const item of additions) {
    if (!item) continue;
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed) merged.add(trimmed);
    } else {
      for (const id of item) {
        const trimmed = id?.trim();
        if (trimmed) merged.add(trimmed);
      }
    }
  }
  return [...merged];
}

function clipHintText(raw: string, limit: number): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
}

function resolveSingleChannelAllowedKbs(
  kbDb: KbDatabase,
  channelId: string,
  explicitType: ChannelType | null,
  botAllowed: ReadonlySet<string>,
): Set<string> {
  const policy = kbDb.getChannelPolicy(channelId);
  const effectiveType = explicitType ?? policy?.channelType ?? inferChannelTypeFromId(channelId);
  if (!effectiveType || !VALID_CHANNEL_TYPES.has(effectiveType)) {
    return new Set<string>();
  }

  if (!policy) {
    return new Set<string>();
  }

  // External IM channels never weaken to INHERIT_BOT even if a stale row was written directly to SQLite.
  if (isExternalChannelType(effectiveType) || isExternalChannelType(policy.channelType)) {
    if (policy.policyMode !== "RESTRICT_ALLOWLIST") {
      return new Set<string>();
    }
    const allow = new Set<string>();
    for (const kbId of policy.kbIds) {
      if (botAllowed.has(kbId)) allow.add(kbId);
    }
    return allow;
  }

  const mode: ChannelPolicyMode = policy.policyMode;
  if (mode === "INHERIT_BOT") {
    return new Set(botAllowed);
  }
  if (mode === "RESTRICT_ALLOWLIST") {
    const allow = new Set<string>();
    for (const kbId of policy.kbIds) {
      if (botAllowed.has(kbId)) allow.add(kbId);
    }
    return allow;
  }
  return new Set<string>();
}

/**
 * Resolve effective allowed knowledge base IDs (Fail-Closed) with three-layer mount priority:
 * 1. Explicit `turnSelectedKbIds` (including `[]` to disable all KBs for this turn) -> `selected ∩ aclCeiling`
 * 2. Omitted (`undefined` / `null`) -> `(personal default_open KBs ∪ bot bound KBs) ∩ channelAllowedKbIds`
 *
 * External IM groups and tainted delegation contexts always fail closed unless explicitly allowlisted
 * and granted to the bot; personal `default_open` KBs apply only in untainted 1:1 desktop chats.
 */
export function resolveEffectiveKbIds(
  kbDb: KbDatabase,
  scope: TurnKnowledgeScope,
  requiredPermBit = KB_PERM_SEARCH,
): string[] {
  try {
    if (!scope || typeof scope.botId !== "string" || !scope.botId.trim()) {
      return [];
    }

    const botId = scope.botId.trim();
    const botEntries = kbDb.getBotKbs(botId);
    const botPermByKb = new Map<string, number>();
    const botSet = new Set<string>();
    for (const entry of botEntries) {
      botPermByKb.set(entry.kbId, entry.permBits);
      if ((entry.permBits & requiredPermBit) !== 0) {
        botSet.add(entry.kbId);
      }
    }

    const channelsToIntersect = new Map<string, ChannelType | null>();
    if (scope.channelId !== null) {
      const normalized = scope.channelId.trim();
      if (!normalized) return [];
      channelsToIntersect.set(normalized, scope.channelType);
    }
    for (const taintedId of scope.restrictedChannelIds ?? []) {
      const normalized = typeof taintedId === "string" ? taintedId.trim() : "";
      if (!normalized) continue;
      if (!channelsToIntersect.has(normalized)) {
        channelsToIntersect.set(
          normalized,
          normalized === scope.channelId ? scope.channelType : inferChannelTypeFromId(normalized),
        );
      }
    }

    let aclCeiling: Set<string>;
    if (channelsToIntersect.size === 0) {
      aclCeiling = new Set<string>(botSet);
      for (const defaultOpenId of kbDb.listDefaultOpenBaseIds()) {
        const explicitPerm = botPermByKb.get(defaultOpenId);
        if (explicitPerm === undefined || (explicitPerm & requiredPermBit) !== 0) {
          aclCeiling.add(defaultOpenId);
        }
      }
    } else {
      if (botSet.size === 0) return [];
      let effective = new Set<string>(botSet);
      for (const [channelId, cType] of channelsToIntersect) {
        const channelAllowed = resolveSingleChannelAllowedKbs(kbDb, channelId, cType, botSet);
        const next = new Set<string>();
        for (const kbId of effective) {
          if (channelAllowed.has(kbId)) {
            next.add(kbId);
          }
        }
        effective = next;
        if (effective.size === 0) return [];
      }
      aclCeiling = effective;
    }

    if (aclCeiling.size === 0) return [];

    if (scope.turnSelectedKbIds !== null && scope.turnSelectedKbIds !== undefined) {
      if (scope.turnSelectedKbIds.length === 0) {
        return [];
      }
      const selected: string[] = [];
      const seen = new Set<string>();
      for (const rawId of scope.turnSelectedKbIds) {
        const kbId = typeof rawId === "string" ? rawId.trim() : "";
        if (!kbId || seen.has(kbId)) continue;
        if (aclCeiling.has(kbId)) {
          seen.add(kbId);
          selected.push(kbId);
        }
      }
      return selected;
    }

    return [...aclCeiling];
  } catch {
    return [];
  }
}

export function hasAnyKnowledgeAccess(kbDb: KbDatabase, scope: TurnKnowledgeScope): boolean {
  return resolveEffectiveKbIds(kbDb, scope, KB_PERM_SEARCH).length > 0;
}

/**
 * Resolves the sanitized catalog of mounted KBs for the current turn (name <= 80 chars,
 * description <= 240 chars) for dynamic `kb_search` hint injection and zero-KB tool hiding.
 */
export function resolveMountedKnowledgeBases(kbDb: KbDatabase, scope: TurnKnowledgeScope): MountedKnowledgeBaseHint[] {
  const effectiveIds = resolveEffectiveKbIds(kbDb, scope, KB_PERM_SEARCH);
  if (effectiveIds.length === 0) return [];
  const mounted: MountedKnowledgeBaseHint[] = [];
  for (const kbId of effectiveIds) {
    const base = kbDb.getBase(kbId);
    if (!base) continue;
    mounted.push({
      id: base.id,
      name: clipHintText(base.name || base.id, KB_HINT_MAX_NAME_CHARS),
      description: clipHintText(base.description, KB_HINT_MAX_DESCRIPTION_CHARS),
    });
  }
  return mounted;
}

export function recordAclDenyHit(
  kbDb: KbDatabase,
  scope: TurnKnowledgeScope,
  detail: { tool: string; kbId?: string | null | undefined; docId?: string | null | undefined; reason: string },
): void {
  try {
    kbDb.appendAuditLog({
      eventType: "DENY_HIT",
      actor: scope.botId || "unknown",
      botId: scope.botId || null,
      channelId: scope.channelId ?? scope.restrictedChannelIds[0] ?? null,
      kbId: detail.kbId ?? null,
      detail: {
        tool: detail.tool,
        docId: detail.docId ?? null,
        channelType: scope.channelType,
        restrictedChannelIds: [...scope.restrictedChannelIds],
        reason: detail.reason,
      },
    });
  } catch {
    // Audit failure must never elevate privileges or break tool execution.
  }
}
