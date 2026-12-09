import type {
  AclAuditEntry,
  AclAuditEventType,
  ChannelKbPolicy,
  ChannelPolicyMode,
  ChannelType,
  KnowledgeBase,
  KnowledgeKbBindings,
} from "@crewbot/contracts/knowledge";
import { isDynamicRecord } from "@crewbot/contracts/runtime-values";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Bot,
  Button,
  Dialog,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  Switch,
  TriangleAlert,
  X,
} from "@crewbot/ui";
import { SlidingTabs } from "@crewbot/ui/sliding-tabs";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { KnowledgeAgentOption, KnowledgeChannelOption, KnowledgePort } from "./knowledge-port";

export interface KnowledgeAclAuditTabProps {
  port: KnowledgePort;
  selectedBase: KnowledgeBase;
  agents: readonly KnowledgeAgentOption[];
  channels: readonly KnowledgeChannelOption[];
}

const POLICY_OPTIONS: ChannelPolicyMode[] = ["INHERIT_BOT", "RESTRICT_ALLOWLIST", "DENY_ALL"];

function channelTypeLabel(type: ChannelType, t: ReturnType<typeof useText>["t"]): string {
  switch (type) {
    case "desktop_channel":
      return t("knowledge.acl.channelDesktop");
    case "feishu_group":
      return t("knowledge.acl.channelFeishuGroup");
    case "feishu_p2p":
      return t("knowledge.acl.channelFeishuP2p");
    case "dingtalk_group":
      return t("knowledge.acl.channelDingtalkGroup");
    case "wecom_group":
      return t("knowledge.acl.channelWecomGroup");
    case "qq_group":
      return t("knowledge.acl.channelQqGroup");
  }
}

function policyModeLabel(mode: ChannelPolicyMode, t: ReturnType<typeof useText>["t"]): string {
  switch (mode) {
    case "INHERIT_BOT":
      return t("knowledge.acl.policyInherit");
    case "RESTRICT_ALLOWLIST":
      return t("knowledge.acl.policyAllowlist");
    case "DENY_ALL":
      return t("knowledge.acl.policyDenyAll");
  }
}

function auditActionLabel(type: AclAuditEventType, t: ReturnType<typeof useText>["t"]): string {
  switch (type) {
    case "GRANT":
      return t("knowledge.audit.eventGrant");
    case "REVOKE":
      return t("knowledge.audit.eventRevoke");
    case "POLICY_CHANGE":
      return t("knowledge.audit.eventPolicyChange");
    case "DENY_HIT":
      return t("knowledge.audit.actionDenyHit");
    case "CITE_STRIP":
      return t("knowledge.audit.actionCiteStrip");
  }
}

function formatAuditDetailSummary(entry: AclAuditEntry): string {
  if (!entry.detailJson || entry.detailJson === "{}") return "—";
  try {
    const parsed = JSON.parse(entry.detailJson);
    if (!isDynamicRecord(parsed)) {
      return entry.detailJson;
    }
    const parts: string[] = [];
    for (const [key, val] of Object.entries(parsed)) {
      if (Array.isArray(val)) {
        parts.push(`${key}: ${val.join(", ")}`);
      } else if (val !== null && val !== undefined) {
        parts.push(`${key}: ${String(val)}`);
      }
    }
    return parts.join(" · ") || entry.detailJson;
  } catch {
    return entry.detailJson;
  }
}

function formatPrettyDetailJson(raw: string): string {
  if (!raw) return "{}";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

interface ChannelRow {
  channelId: string;
  channelType: ChannelType;
  displayName: string;
  policyMode: ChannelPolicyMode;
  kbIds: string[];
  hasAccess: boolean;
  isExternal: boolean;
}

type AuditFilterTab = "ALL" | "BLOCKED";

/** Reverse ACL bindings view (assistants, desktop channels, external IM groups) + audit log timeline. */
export function KnowledgeAclAuditTab(props: KnowledgeAclAuditTabProps): JSX.Element {
  const { t, format, errorMessage } = useText();
  const [loading, setLoading] = createSignal(true);
  const [mutatingId, setMutatingId] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [bindings, setBindings] = createSignal<KnowledgeKbBindings | null>(null);
  const [allPolicies, setAllPolicies] = createSignal<ChannelKbPolicy[]>([]);
  const [auditLogs, setAuditLogs] = createSignal<AclAuditEntry[]>([]);
  const [filterTab, setFilterTab] = createSignal<AuditFilterTab>("ALL");
  const [detailEntry, setDetailEntry] = createSignal<AclAuditEntry | null>(null);

  const canManage = () => props.port.canManage !== false;

  async function refreshAll(kbId: string): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      const [kbBindings, policies, logs] = await Promise.all([
        props.port.getKbBindings ? props.port.getKbBindings(kbId) : Promise.resolve({ kbId, bots: [], channels: [] }),
        props.port.listChannelPolicies ? props.port.listChannelPolicies() : Promise.resolve([]),
        props.port.listAuditLogs ? props.port.listAuditLogs({ kbId, limit: 100 }) : Promise.resolve([]),
      ]);
      setBindings(kbBindings);
      setAllPolicies(policies);
      setAuditLogs(logs);
    } catch (err) {
      setError(errorMessage(err, t("knowledge.acl.updateFailed")));
    } finally {
      setLoading(false);
    }
  }

  createEffect(
    () => ({ kbId: props.selectedBase.id, port: props.port }),
    ({ kbId }) => {
      void refreshAll(kbId);
    },
  );

  const boundBotIds = createMemo(() => new Set((bindings()?.bots ?? []).map((entry) => entry.botId)));

  const channelRows = createMemo<ChannelRow[]>(() => {
    const kbId = props.selectedBase.id;
    const byId = new Map<string, ChannelKbPolicy>();
    for (const policy of allPolicies()) {
      byId.set(policy.channelId, policy);
    }
    for (const policy of bindings()?.channels ?? []) {
      if (!byId.has(policy.channelId)) byId.set(policy.channelId, policy);
    }
    const rows: ChannelRow[] = [];
    for (const desktop of props.channels) {
      const existing = byId.get(desktop.id);
      byId.delete(desktop.id);
      const policyMode = existing?.policyMode ?? "INHERIT_BOT";
      const kbIds = existing?.kbIds ?? [];
      rows.push({
        channelId: desktop.id,
        channelType: "desktop_channel",
        displayName: existing?.displayName || desktop.name,
        policyMode,
        kbIds,
        hasAccess: policyMode === "INHERIT_BOT" || (policyMode === "RESTRICT_ALLOWLIST" && kbIds.includes(kbId)),
        isExternal: false,
      });
    }
    for (const policy of byId.values()) {
      const isExternal = policy.channelType !== "desktop_channel";
      // External channels may never inherit assistant permissions; coerce stale INHERIT_BOT to DENY_ALL.
      const effectiveMode: ChannelPolicyMode =
        isExternal && policy.policyMode === "INHERIT_BOT" ? "DENY_ALL" : policy.policyMode;
      rows.push({
        channelId: policy.channelId,
        channelType: policy.channelType,
        displayName: policy.displayName || policy.channelId,
        policyMode: effectiveMode,
        kbIds: policy.kbIds,
        hasAccess:
          effectiveMode === "RESTRICT_ALLOWLIST" ? policy.kbIds.includes(kbId) : effectiveMode === "INHERIT_BOT",
        isExternal,
      });
    }
    return rows;
  });

  const filteredAuditLogs = createMemo(() => {
    const logs = auditLogs();
    if (filterTab() === "BLOCKED") {
      return logs.filter((entry) => entry.eventType === "CITE_STRIP" || entry.eventType === "DENY_HIT");
    }
    return logs;
  });

  function effectivePolicyForKb(row: ChannelRow): ChannelPolicyMode {
    const kbId = props.selectedBase.id;
    if (row.policyMode === "INHERIT_BOT" && !row.isExternal) return "INHERIT_BOT";
    if (row.policyMode === "RESTRICT_ALLOWLIST" && row.kbIds.includes(kbId)) return "RESTRICT_ALLOWLIST";
    return "DENY_ALL";
  }

  async function toggleBotAccess(botId: string, currentlyGranted: boolean): Promise<void> {
    if (!canManage() || mutatingId() !== null) return;
    const kbId = props.selectedBase.id;
    setMutatingId(`bot:${botId}`);
    setError(null);
    try {
      if (currentlyGranted) {
        await props.port.revokeKbBinding?.({ kbId, targetKind: "bot", targetId: botId });
      } else if (props.port.getBotKbs && props.port.setBotKbs) {
        const current = await props.port.getBotKbs(botId);
        const nextIds = [...new Set([...current.map((entry) => entry.kbId), kbId])];
        await props.port.setBotKbs({ botId, kbIds: nextIds });
      }
      await refreshAll(kbId);
    } catch (err) {
      setError(errorMessage(err, t("knowledge.acl.updateFailed")));
    } finally {
      setMutatingId(null);
    }
  }

  async function changeChannelPolicy(row: ChannelRow, nextMode: ChannelPolicyMode): Promise<void> {
    if (!canManage() || mutatingId() !== null) return;
    if (row.isExternal && nextMode === "INHERIT_BOT") return;
    const kbId = props.selectedBase.id;
    setMutatingId(`channel:${row.channelId}`);
    setError(null);
    try {
      if (nextMode === "INHERIT_BOT") {
        await props.port.setChannelPolicy?.({
          channelId: row.channelId,
          channelType: row.channelType,
          displayName: row.displayName,
          policyMode: "INHERIT_BOT",
          kbIds: [],
        });
      } else if (nextMode === "RESTRICT_ALLOWLIST") {
        const nextIds = [...new Set([...row.kbIds, kbId])];
        await props.port.setChannelPolicy?.({
          channelId: row.channelId,
          channelType: row.channelType,
          displayName: row.displayName,
          policyMode: "RESTRICT_ALLOWLIST",
          kbIds: nextIds,
        });
      } else {
        const hasOtherKbs = row.policyMode === "RESTRICT_ALLOWLIST" && row.kbIds.some((id) => id !== kbId);
        if (hasOtherKbs && props.port.revokeKbBinding) {
          await props.port.revokeKbBinding({ kbId, targetKind: "channel", targetId: row.channelId });
        } else {
          await props.port.setChannelPolicy?.({
            channelId: row.channelId,
            channelType: row.channelType,
            displayName: row.displayName,
            policyMode: "DENY_ALL",
            kbIds: [],
          });
        }
      }
      await refreshAll(kbId);
    } catch (err) {
      setError(errorMessage(err, t("knowledge.acl.updateFailed")));
    } finally {
      setMutatingId(null);
    }
  }

  return (
    <section class="kb-acl-tab" aria-label={t("knowledge.page.tabAcl")}>
      <Show when={error()}>
        {(message) => (
          <Alert tone="danger" report={false}>
            <AlertIcon>
              <TriangleAlert />
            </AlertIcon>
            <AlertContent>
              <AlertDescription>{message()}</AlertDescription>
            </AlertContent>
          </Alert>
        )}
      </Show>

      <Show
        when={!loading()}
        fallback={
          <div class="kb-centered-state">
            <Spinner size="md" label={t("knowledge.page.loading")} />
          </div>
        }
      >
        <div class="kb-acl-grid">
          {/* Left column: Assistant access toggles */}
          <div class="kb-acl-section">
            <header class="kb-acl-sec-head">
              <h3 class="kb-acl-sec-title">{t("knowledge.acl.assistantsHeading")}</h3>
              <span class="kb-acl-sec-sub">{t("knowledge.acl.assistantsSub")}</span>
            </header>
            <Show
              when={props.agents.length > 0}
              fallback={<p class="kb-muted-copy">{t("knowledge.acl.assistantsEmpty")}</p>}
            >
              <ul class="kb-acl-list">
                <For each={props.agents}>
                  {(agent) => {
                    const granted = () => boundBotIds().has(agent.id);
                    const busy = () => mutatingId() === `bot:${agent.id}`;
                    return (
                      <li class="kb-acl-assistant-row">
                        <span class="kb-acl-avatar" aria-hidden="true">
                          <Bot aria-hidden="true" />
                        </span>
                        <span class="kb-acl-row-name kb-truncate">{agent.name}</span>
                        <Switch
                          size="sm"
                          checked={granted()}
                          disabled={!canManage() || mutatingId() !== null}
                          aria-busy={busy() ? "true" : undefined}
                          aria-label={agent.name}
                          onChange={() => void toggleBotAccess(agent.id, granted())}
                        />
                      </li>
                    );
                  }}
                </For>
              </ul>
            </Show>
          </div>

          {/* Right column: Channel policy table (Name | Type | Policy dropdown) */}
          <div class="kb-acl-section">
            <header class="kb-acl-sec-head">
              <h3 class="kb-acl-sec-title">{t("knowledge.acl.channelsHeading")}</h3>
              <span class="kb-acl-sec-sub">{t("knowledge.acl.channelsSub")}</span>
            </header>
            <Show
              when={channelRows().length > 0}
              fallback={<p class="kb-muted-copy">{t("knowledge.acl.channelsEmpty")}</p>}
            >
              <table class="kb-acl-policy-table" aria-label={t("knowledge.acl.channelsTitle")}>
                <thead>
                  <tr class="kb-acl-policy-head">
                    <th scope="col" class="kb-acl-policy-th">
                      {t("knowledge.acl.colName")}
                    </th>
                    <th scope="col" class="kb-acl-policy-th">
                      {t("knowledge.acl.colType")}
                    </th>
                    <th scope="col" class="kb-acl-policy-th">
                      {t("knowledge.acl.colPolicy")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <For each={channelRows()}>
                    {(row) => {
                      const currentMode = () => effectivePolicyForKb(row);
                      const isBusy = () => mutatingId() === `channel:${row.channelId}`;
                      return (
                        <tr class="kb-acl-policy-row" data-external={row.isExternal ? "true" : "false"}>
                          <td class="kb-acl-policy-cell kb-acl-policy-name">
                            <span class="kb-truncate" title={row.displayName}>
                              {row.displayName}
                            </span>
                          </td>
                          <td class="kb-acl-policy-cell kb-acl-policy-type">
                            <span class="kb-truncate">{channelTypeLabel(row.channelType, t)}</span>
                          </td>
                          <td class="kb-acl-policy-cell kb-acl-policy-select-cell">
                            <Select<ChannelPolicyMode>
                              options={POLICY_OPTIONS}
                              value={currentMode()}
                              optionValue={(opt) => opt}
                              optionTextValue={(opt) => policyModeLabel(opt, t)}
                              optionDisabled={(opt) => row.isExternal && opt === "INHERIT_BOT"}
                              disabled={!canManage() || isBusy()}
                              placement="bottom-end"
                              sameWidth={false}
                              onChange={(next) => {
                                if (next && next !== currentMode()) {
                                  void changeChannelPolicy(row, next);
                                }
                              }}
                              itemComponent={(itemProps) => {
                                const mode = itemProps.item.rawValue;
                                const isInheritDisabled = row.isExternal && mode === "INHERIT_BOT";
                                return (
                                  <SelectItem item={itemProps.item} class="kb-acl-policy-item">
                                    <span class="kb-acl-policy-option">
                                      <span>{policyModeLabel(mode, t)}</span>
                                      <Show when={isInheritDisabled}>
                                        <span class="kb-acl-disabled-note">
                                          {t("knowledge.acl.externalInheritDisabled")}
                                        </span>
                                      </Show>
                                    </span>
                                  </SelectItem>
                                );
                              }}
                            >
                              <SelectTrigger
                                size="sm"
                                class="kb-acl-policy-trigger"
                                aria-label={`${row.displayName} ${t("knowledge.acl.colPolicy")}`}
                              >
                                <SelectValue<ChannelPolicyMode>>
                                  {(state) => policyModeLabel(state.selectedOption() ?? currentMode(), t)}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent class="kb-acl-policy-content" />
                            </Select>
                          </td>
                        </tr>
                      );
                    }}
                  </For>
                </tbody>
              </table>
            </Show>
          </div>
        </div>

        {/* Full-width Audit table below */}
        <div class="kb-acl-audit-section">
          <header class="kb-acl-audit-head">
            <div class="kb-acl-sec-head">
              <h3 class="kb-acl-sec-title">{t("knowledge.audit.heading")}</h3>
              <span class="kb-acl-sec-sub">{t("knowledge.audit.recentSubtitle")}</span>
            </div>
            <SlidingTabs.Root
              value={filterTab()}
              onChange={(next) => {
                if (next === "ALL" || next === "BLOCKED") setFilterTab(next);
              }}
            >
              <SlidingTabs.List class="kb-segmented-tabs kb-acl-audit-filter">
                <SlidingTabs.Trigger value="ALL">{t("knowledge.audit.filterTabAll")}</SlidingTabs.Trigger>
                <SlidingTabs.Trigger value="BLOCKED">{t("knowledge.audit.filterTabBlocked")}</SlidingTabs.Trigger>
              </SlidingTabs.List>
            </SlidingTabs.Root>
          </header>

          <Show
            when={filteredAuditLogs().length > 0}
            fallback={<p class="kb-muted-copy">{t("knowledge.audit.empty")}</p>}
          >
            <table class="kb-acl-audit-table" aria-label={t("knowledge.audit.title")}>
              <thead>
                <tr class="kb-acl-audit-th-row">
                  <th scope="col" class="kb-acl-audit-th">
                    {t("knowledge.audit.colTime")}
                  </th>
                  <th scope="col" class="kb-acl-audit-th">
                    {t("knowledge.audit.colActor")}
                  </th>
                  <th scope="col" class="kb-acl-audit-th">
                    {t("knowledge.audit.colAction")}
                  </th>
                  <th scope="col" class="kb-acl-audit-th">
                    {t("knowledge.audit.colDetail")}
                  </th>
                </tr>
              </thead>
              <tbody>
                <For each={filteredAuditLogs()}>
                  {(entry) => {
                    const isWarn = () => entry.eventType === "CITE_STRIP" || entry.eventType === "DENY_HIT";
                    const summary = () => formatAuditDetailSummary(entry);
                    const hasDetail = () =>
                      entry.eventType === "CITE_STRIP" || Boolean(entry.detailJson && entry.detailJson !== "{}");
                    return (
                      <tr class="kb-acl-audit-row">
                        <td class="kb-acl-audit-cell kb-acl-audit-time">
                          {format.date(entry.createdAt, { dateStyle: "short", timeStyle: "short" })}
                        </td>
                        <td class="kb-acl-audit-cell kb-acl-audit-actor">
                          <span class="kb-truncate" title={entry.actor}>
                            {entry.actor}
                          </span>
                        </td>
                        <td
                          class={
                            isWarn()
                              ? "kb-acl-audit-cell kb-acl-audit-action kb-acl-audit-warn"
                              : "kb-acl-audit-cell kb-acl-audit-action"
                          }
                        >
                          {auditActionLabel(entry.eventType, t)}
                        </td>
                        <td class="kb-acl-audit-cell kb-acl-audit-detail">
                          <div class="kb-acl-audit-detail-inner">
                            <span class="kb-acl-audit-detail-text kb-truncate" title={summary()}>
                              {summary()}
                            </span>
                            <Show when={hasDetail()}>
                              <Button
                                variant="link"
                                size="xs"
                                type="button"
                                class="kb-acl-audit-view"
                                onClick={() => setDetailEntry(entry)}
                              >
                                {t("knowledge.audit.viewDetail")}
                              </Button>
                            </Show>
                          </div>
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </Show>
        </div>
      </Show>

      {/* Audit Event Detail Dialog */}
      <Dialog.Root
        open={detailEntry() !== null}
        onOpenChange={(open) => {
          if (!open) setDetailEntry(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="kb-dialog-overlay" />
          <Dialog.Content class="kb-modal-medium">
            <header class="kb-drawer-header">
              <Dialog.Title as="h2" class="kb-drawer-title">
                {t("knowledge.audit.detailTitle")}
              </Dialog.Title>
              <Dialog.CloseButton as={IconButton} variant="ghost" size="icon-xs" label={t("common.close")}>
                <X aria-hidden="true" />
              </Dialog.CloseButton>
            </header>
            <Show when={detailEntry()}>
              {(entry) => (
                <div class="kb-modal-body kb-form-stack">
                  <div class="kb-acl-detail-grid">
                    <span class="kb-section-label">{t("knowledge.audit.colTime")}</span>
                    <span class="kb-acl-detail-val">
                      {format.date(entry().createdAt, { dateStyle: "medium", timeStyle: "medium" })}
                    </span>
                    <span class="kb-section-label">{t("knowledge.audit.colActor")}</span>
                    <span class="kb-acl-detail-val">{entry().actor}</span>
                    <span class="kb-section-label">{t("knowledge.audit.colAction")}</span>
                    <span class="kb-acl-detail-val">
                      {auditActionLabel(entry().eventType, t)} ({entry().eventType})
                    </span>
                    <Show when={entry().botId}>
                      {(botId) => (
                        <>
                          <span class="kb-section-label">{t("knowledge.audit.detailBot")}</span>
                          <span class="kb-acl-detail-val">{botId()}</span>
                        </>
                      )}
                    </Show>
                    <Show when={entry().channelId}>
                      {(channelId) => (
                        <>
                          <span class="kb-section-label">{t("knowledge.audit.detailChannel")}</span>
                          <span class="kb-acl-detail-val">{channelId()}</span>
                        </>
                      )}
                    </Show>
                  </div>
                  <div class="kb-acl-detail-payload-wrap">
                    <span class="kb-section-label">{t("knowledge.audit.detailPayload")}</span>
                    <pre class="kb-acl-detail-payload">{formatPrettyDetailJson(entry().detailJson)}</pre>
                  </div>
                </div>
              )}
            </Show>
            <footer class="kb-drawer-footer">
              <Button variant="secondary" type="button" onClick={() => setDetailEntry(null)}>
                {t("common.close")}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
