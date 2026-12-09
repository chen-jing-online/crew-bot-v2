import { BRAND_PUBLIC_URLS } from "@crewbot/contracts/brand";
import { PERSONAL_LOCAL_MODE } from "@crewbot/contracts/personal-local-mode";
import { classifyFailure } from "@crewbot/telemetry";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AppWindow,
  Bell,
  BookOpen,
  Button,
  CircleArrowDown,
  Dialog,
  Gauge,
  HardDrive,
  IconButton,
  Info,
  Input,
  ItemGroup,
  KeyRound,
  Mic,
  MousePointer2,
  Palette,
  Plug,
  Search,
  SettingsSection,
  SlidersHorizontal,
  Smartphone,
  Smile,
  Sparkles,
  Text,
  TriangleAlert,
  UserRound,
  X,
} from "@crewbot/ui";
import type { ProviderSettingsDetail } from "@crewbot/ui/features/settings/ProviderSettingsPage";
import { SaveBarDock } from "@crewbot/ui/features/settings/SettingsDialogShell";
import { SettingsProfileTab } from "@crewbot/ui/features/settings/SettingsProfileTab";
import { SettingsUpdatesTab } from "@crewbot/ui/features/settings/SettingsUpdatesTab";
import { createSettingsProfileStore } from "@crewbot/ui/features/settings/stores/profile-store";
import { createSettingsUpdatesStore } from "@crewbot/ui/features/settings/stores/updates-store";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  For,
  getOwner,
  Match,
  merge,
  onCleanup,
  runWithOwner,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { actionToast } from "../../action-toast";
import { ServerBrowserProfilesPanel } from "../browser/ServerBrowserProfilesPanel";
import { ComputerUseSetup } from "../computer-use/ComputerUseSetup";
import { ServerStoragePanel } from "../files/ServerStoragePanel";
import { canManageStorage, serverHasBackgroundProcesses, serverHasStorage } from "../files/storage-usage";
import { createServerAgentsSection, type ServerAgentsSection } from "../servers/ServerAgentsSection";
import { ServerBrowsingMemorySetting } from "../servers/ServerBrowsingMemorySetting";
import { type McpPanelDetail, ServerMcpPanel } from "../servers/ServerMcpPanel";
import { ServerMemoryLimitSetting } from "../servers/ServerMemoryLimitSetting";
import { ServerMemoryReviewSetting } from "../servers/ServerMemoryReviewSetting";
import { ServerPersonalitySetting } from "../servers/ServerPersonalitySetting";
import type { ServerSettingsModalProps, ServerSettingsSection } from "../servers/ServerSettingsModal";
import { ServerSkillLearningSetting } from "../servers/ServerSkillLearningSetting";
import { ServerTimezoneSetting } from "../servers/ServerTimezoneSetting";
import { ServerTurnLimitsSetting } from "../servers/ServerTurnLimitsSetting";
import { ServerUpdatePanel } from "../servers/ServerUpdatePanel";
import { serverCanAdminister, serverCanManageMcp } from "../servers/server-capabilities";
import type { ServerSettingsSectionHost } from "../servers/server-settings-section";
import { ServerVaultPanel } from "../vault/ServerVaultPanel";
import { createNotificationLevelsStore } from "./notification-levels-store";
import { PhoneRemoteSettingsSection } from "./PhoneRemoteSettingsSection";
import { HostProviderSettingsPanel } from "./ProviderSettingsSection";
import type {
  HostClaudeCompactWindowOptions,
  ProviderClaudeCompactWindowSource,
} from "./provider-claude-compact-window";
import type { HostClaudeUserSetupOptions, ProviderClaudeUserSetupSource } from "./provider-claude-user-setup";
import type { HostDefaultProviderOptions, HostDefaultProviderSource } from "./provider-host-default";
import type { HostModelVisibilityOptions, ProviderModelVisibilitySource } from "./provider-model-visibility";
import type { HostPromptCacheTtlOptions, ProviderPromptCacheSource } from "./provider-prompt-cache";
import { SettingsAboutTab } from "./SettingsAboutTab";
import { SettingsAppearanceTab } from "./SettingsAppearanceTab";
import { SettingsGeneralTab } from "./SettingsGeneralTab";
import type { SettingsModalProps } from "./SettingsModal";
import { SettingsNotificationsTab } from "./SettingsNotificationsTab";
import { SettingsVoiceTab } from "./SettingsVoiceTab";
import { navItem, type SettingsTab, settingsRowShown, settingsTabShown } from "./settings-tabs";
import { createSettingsVoiceStore } from "./settings-voice-store";

export type UnifiedSettingsSectionId =
  | "profile"
  | "general"
  | "appearance"
  | "notifications"
  | "voice"
  | "phone-remote"
  | "providers"
  | "mcp"
  | "vault"
  | "agents"
  | "personality"
  | "browser-profiles"
  | "usage"
  | "storage"
  | "computer-use"
  | "updates"
  | "about";

export type UnifiedPersonalProps = Omit<SettingsModalProps, "open" | "page" | "initialTab" | "openTab">;
export type UnifiedHostProps = Omit<ServerSettingsModalProps, "open" | "page" | "initialSection">;

export interface UnifiedSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  restoreFocusTarget?: HTMLElement | null | undefined;
  /** Controlled initial/requested section; changes with `requestNonce`. */
  requestSection?: UnifiedSettingsSectionId | null | undefined;
  requestNonce?: number | undefined;
  /** Optional initial query (helpful in tests/stories). */
  defaultQuery?: string | undefined;
  personal: UnifiedPersonalProps;
  server: UnifiedHostProps | null;
  renderUsage?: ((info: { serverId: string; hostName: string; onBack: () => void }) => JSX.Element) | undefined;
  /** Called whenever MCP section is shown (for lazy-loading MCP servers). */
  onMcpShown?: (() => void) | undefined;
}

interface NavDescriptor {
  id: UnifiedSettingsSectionId;
  group: 1 | 2 | 3 | 4 | 5;
  label: string;
  icon: typeof SlidersHorizontal;
}

interface SearchCatalogEntry {
  id: string;
  section: UnifiedSettingsSectionId;
  sectionLabel: string;
  title: string;
  description: string;
  rowKey: string;
  icon: typeof SlidersHorizontal;
}

/** Maps any legacy `SettingsTab` request onto its D0 unified section. */
export function mapPersonalTabToUnified(tab: SettingsTab | undefined) {
  switch (tab) {
    case "profile":
      return "profile" as const;
    case "appearance":
      return "appearance" as const;
    case "notifications":
      return "notifications" as const;
    case "voice":
      return "voice" as const;
    case "computer-use":
      return "computer-use" as const;
    case "updates":
      return "updates" as const;
    case "about":
      return "about" as const;
    default:
      return "general" as const;
  }
}

/** Maps any legacy `ServerSettingsSection` request onto its D0 unified section. */
export function mapServerSectionToUnified(section: ServerSettingsSection | null | undefined) {
  switch (section) {
    case "providers":
      return "providers" as const;
    case "mcp":
      return "mcp" as const;
    case "vault":
      return "vault" as const;
    case "personality":
      return "agents" as const;
    case "browser-profiles":
      return "browser-profiles" as const;
    case "storage":
      return "storage" as const;
    case "updates":
      return "updates" as const;
    default:
      return "agents" as const;
  }
}

function normalizeUnifiedSection(section: UnifiedSettingsSectionId | null | undefined): UnifiedSettingsSectionId {
  if (!section) return "general";
  return section === "personality" ? "agents" : section;
}

export function UnifiedSettingsDialog(props: UnifiedSettingsDialogProps) {
  const { t, errorMessage } = useText();
  const [section, setSection] = createSignal<UnifiedSettingsSectionId>(
    untrack(() => normalizeUnifiedSection(props.requestSection)),
  );
  const [query, setQuery] = createSignal(untrack(() => props.defaultQuery ?? ""));
  const [dialogElement, setDialogElement] = createSignal<HTMLElement | undefined>();
  const [bodyElement, setBodyElement] = createSignal<HTMLElement | undefined>();
  const [busy, setBusy] = createSignal<string | null>(null);
  const [mcpDetail, setMcpDetail] = createSignal<McpPanelDetail | null>(null);
  const [providerDetail, setProviderDetail] = createSignal<ProviderSettingsDetail | null>(null);
  let highlightTimer: number | undefined;
  let restoreTarget: HTMLElement | null = null;
  let wasOpen = false;
  let disposeServerAgents: (() => void) | undefined;
  const owner = getOwner();
  const [serverAgents, setServerAgents] = createSignal<ServerAgentsSection | null>(null);

  onCleanup(() => {
    if (highlightTimer !== undefined) window.clearTimeout(highlightTimer);
    disposeServerAgents?.();
    disposeServerAgents = undefined;
  });

  // Personal domain stores (created at dialog root so state stays intact while switching tabs)
  const { onListAccountSessions, onRevokeAccountSession, processAvatarFile } = props.personal;
  const profile = createSettingsProfileStore(
    {
      get open() {
        return props.open;
      },
      get account() {
        return props.personal.account;
      },
      onUpdateAccountName: (name) => props.personal.onUpdateAccountName(name),
      onUpdateAccountAvatar: (image) => props.personal.onUpdateAccountAvatar(image),
      ...(onListAccountSessions ? { onListAccountSessions } : {}),
      ...(onRevokeAccountSession ? { onRevokeAccountSession } : {}),
      ...(processAvatarFile ? { processAvatarFile } : {}),
    },
    () => props.open && section() === "profile",
  );
  const { onCancelScheduledRestart, onRestartWhenIdle, onCancelIdleRestart } = props.personal;
  const updates = createSettingsUpdatesStore({
    get appInfo() {
      return props.personal.appInfo ?? null;
    },
    get updateStatus() {
      return props.personal.updateStatus;
    },
    onUpdateAction: () => props.personal.onUpdateAction(),
    ...(onCancelScheduledRestart ? { onCancelScheduledRestart } : {}),
    ...(onRestartWhenIdle ? { onRestartWhenIdle } : {}),
    ...(onCancelIdleRestart ? { onCancelIdleRestart } : {}),
  });
  const voice = createSettingsVoiceStore(() => props.open && section() === "voice");
  const notificationLevels = createNotificationLevelsStore({
    visible: () => props.open && section() === "notifications",
    servers: () => props.personal.servers ?? [],
  });

  const local = () => props.server?.server.kind === "local";
  const hostName = () => {
    const server = props.server?.server;
    if (!server) return "";
    return server.kind === "local" ? undefined : server.name;
  };
  const actionsAvailable = () => {
    const server = props.server?.server;
    if (!server) return false;
    return server.kind === "local" || server.state === "online";
  };
  const configured = () => (local() ? Boolean(props.server?.hostStatus?.configured) : true);
  const published = () =>
    local() ? props.server?.hostStatus?.phase === "online" : props.server?.server.state === "online";
  const canManageMcp = () => {
    const server = props.server?.server;
    if (!server) return false;
    return server.role === "owner" || server.role === "admin" || serverCanManageMcp(server);
  };

  async function runHost(key: string, action: () => Promise<void>): Promise<boolean> {
    if (busy()) return false;
    setBusy(key);
    try {
      await action();
      return true;
    } catch (error) {
      actionToast.error(t("server.settings.actionFailedTitle"), {
        ...{ description: errorMessage(error, t("server.settings.actionFailed")) },
        report: { operation: "settings", source: "action", cause_code: classifyFailure(error) },
      });
      return false;
    } finally {
      setBusy(null);
    }
  }

  createEffect(
    () => (props.server ? `${props.server.server.id}:${Boolean(props.server.agentDefaults)}` : null),
    (serverKey) => {
      disposeServerAgents?.();
      disposeServerAgents = undefined;
      if (!serverKey) {
        setServerAgents(null);
        return;
      }
      const initial = untrack(() => props.server);
      if (!initial) {
        setServerAgents(null);
        return;
      }
      const createSection = () =>
        createRoot((dispose) => {
          disposeServerAgents = dispose;
          const reactiveHostProps: ServerSettingsModalProps = merge(() => props.server ?? initial, {
            get open() {
              return props.open;
            },
            page: undefined,
          });
          const hostSectionAdapter: ServerSettingsSectionHost = {
            props: reactiveHostProps,
            local,
            configured,
            published,
            actionsAvailable,
            menuMount: dialogElement,
            busy,
            run: runHost,
            showCopyError() {
              actionToast.error(t("server.settings.copyFailedTitle"), {
                ...{ description: t("server.settings.copyFailed") },
                report: { operation: "settings", source: "action", cause_code: "unknown" },
              });
            },
          };
          return createServerAgentsSection(hostSectionAdapter, () => props.open && section() === "agents");
        });
      const created = owner ? runWithOwner(owner, createSection) : createSection();
      setServerAgents(created ?? null);
    },
  );

  // Capabilities checks for host sections (mirroring ServerSettingsModal without leaking local server chrome)
  const canSetTimezone = () => {
    const s = props.server;
    return Boolean(s?.hostTimezone && serverCanAdminister(s.server, "host-timezone-v1") && actionsAvailable());
  };
  const canSetTurnLimits = () => {
    const s = props.server;
    return Boolean(s?.hostTurnLimits && serverCanAdminister(s.server, "host-turn-limits-v1") && actionsAvailable());
  };
  const canSetMemoryLimit = () => {
    const s = props.server;
    return Boolean(s?.hostMemoryLimit && serverCanAdminister(s.server, "agent-memory-limit-v1") && actionsAvailable());
  };
  const canSetMemoryReview = () => {
    const s = props.server;
    return Boolean(s?.memoryReview && serverCanAdminister(s.server, "memory-review-v1") && actionsAvailable());
  };
  const canSetSkillLearning = () => {
    const s = props.server;
    return Boolean(s?.skillLearning && serverCanAdminister(s.server, "skill-learning-v1") && actionsAvailable());
  };
  const canSetBrowsingMemory = () => {
    const s = props.server;
    return Boolean(s?.browsingMemory && serverCanAdminister(s.server, "browsing-memory-v1") && actionsAvailable());
  };
  const hasHostRuntimeSettings = () =>
    canSetTimezone() ||
    canSetTurnLimits() ||
    canSetMemoryLimit() ||
    canSetMemoryReview() ||
    canSetSkillLearning() ||
    canSetBrowsingMemory();

  function personalityOptions() {
    const s = props.server;
    if (!s?.hostPersonality || !actionsAvailable() || !serverCanAdminister(s.server, "host-personality-v1"))
      return undefined;
    return s.hostPersonality;
  }
  function promptCacheSource(): ProviderPromptCacheSource | undefined {
    const s = props.server;
    const options: HostPromptCacheTtlOptions | undefined = s?.hostPromptCacheTtl;
    if (!s || !options || !actionsAvailable() || !serverCanAdminister(s.server, "prompt-cache-ttl-v1"))
      return undefined;
    return { ...options, serverId: s.server.id };
  }
  function claudeUserSetupSource(): ProviderClaudeUserSetupSource | undefined {
    const s = props.server;
    const options: HostClaudeUserSetupOptions | undefined = s?.claudeUserSetup;
    if (!s || !options || !actionsAvailable() || !serverCanAdminister(s.server, "claude-user-setup-v1"))
      return undefined;
    return { ...options, serverId: s.server.id, remote: !local() };
  }
  function claudeCompactWindowSource(): ProviderClaudeCompactWindowSource | undefined {
    const s = props.server;
    const options: HostClaudeCompactWindowOptions | undefined = s?.claudeCompactWindow;
    if (!s || !options || !actionsAvailable() || !serverCanAdminister(s.server, "claude-compact-window-v1"))
      return undefined;
    return { ...options, serverId: s.server.id };
  }
  function modelVisibilitySource(): ProviderModelVisibilitySource | undefined {
    const s = props.server;
    const options: HostModelVisibilityOptions | undefined = s?.hostModelVisibility;
    if (!s || !options || !actionsAvailable() || !serverCanAdminister(s.server, "model-visibility-v1"))
      return undefined;
    return { ...options, serverId: s.server.id };
  }
  function hostDefaultProviderSource(): HostDefaultProviderSource | undefined {
    const s = props.server;
    const options: HostDefaultProviderOptions | undefined = s?.hostDefaultProvider;
    if (!s || !options || local() || !actionsAvailable() || !serverCanAdminister(s.server, "provider-default-v1"))
      return undefined;
    return { ...options, serverId: s.server.id };
  }

  const windowSpec = () => ({
    platform: props.personal.appInfo?.platform,
    chatWindow: props.personal.chatWindow === true,
  });

  const personalUpdatesShown = () => settingsTabShown("updates", windowSpec());
  const updatesShown = () => personalUpdatesShown() || Boolean(props.server && !local() && props.server.hostUpdate);

  const visibleNav = createMemo((): readonly NavDescriptor[] => {
    const s = props.server;
    const items: NavDescriptor[] = [
      // Group 1
      { id: "profile", group: 1, label: t("settings.tab.profile.title"), icon: UserRound },
      { id: "general", group: 1, label: t("settings.tab.general.title"), icon: SlidersHorizontal },
      { id: "appearance", group: 1, label: t("settings.tab.appearance.title"), icon: Palette },
      { id: "notifications", group: 1, label: t("settings.tab.notifications.title"), icon: Bell },
      { id: "voice", group: 1, label: t("settings.tab.voice.title"), icon: Mic },
      { id: "phone-remote", group: 1, label: t("settings.tab.phoneRemote.title"), icon: Smartphone },
    ];
    // Group 2
    if (s && (s.providers || s.onSwitchToManageProviders)) {
      items.push({ id: "providers", group: 2, label: t("server.settings.providersTitle"), icon: Sparkles });
    }
    if (s?.mcpServers && serverCanManageMcp(s.server)) {
      items.push({ id: "mcp", group: 2, label: t("server.settings.mcpTitle"), icon: Plug });
    }
    if (s?.vault) {
      items.push({ id: "vault", group: 2, label: t("server.settings.vaultTitle"), icon: KeyRound });
    }
    // Group 3
    if (s && (serverAgents()?.available() || hasHostRuntimeSettings() || Boolean(personalityOptions()))) {
      items.push({ id: "agents", group: 3, label: t("settings.tab.agents.title"), icon: BookOpen });
    }
    if (s?.browserProfiles) {
      items.push({ id: "browser-profiles", group: 3, label: t("browser.profiles.title"), icon: AppWindow });
    }
    // Group 4
    if (s) {
      items.push({ id: "usage", group: 4, label: t("app.rail.usage"), icon: Gauge });
    }
    if (s?.storage && serverHasStorage(s.server)) {
      items.push({ id: "storage", group: 4, label: t("server.settings.storageTitle"), icon: HardDrive });
    }
    // Group 5
    items.push({ id: "computer-use", group: 5, label: t("settings.tab.computerUse.title"), icon: MousePointer2 });
    if (updatesShown()) {
      items.push({ id: "updates", group: 5, label: t("settings.tab.updates.title"), icon: CircleArrowDown });
    }
    items.push({ id: "about", group: 5, label: t("settings.tab.about.title"), icon: Info });
    return items;
  });

  const navGroups = createMemo(() => {
    const items = visibleNav();
    return ([1, 2, 3, 4, 5] as const)
      .map((group) => ({ group, items: items.filter((item) => item.group === group) }))
      .filter((entry) => entry.items.length > 0);
  });

  const navLabel = (id: UnifiedSettingsSectionId): string =>
    visibleNav().find((item) => item.id === id)?.label ?? t("app.rail.settings");

  // Validate active section stays visible when capabilities change; react to external open requests.
  createEffect(
    () => ({ open: props.open, nonce: props.requestNonce ?? 0, requested: props.requestSection }),
    ({ open, requested }) => {
      if (!open) return;
      if (requested) {
        const target = normalizeUnifiedSection(requested);
        const match = visibleNav().find((item) => item.id === target);
        setSection(match ? match.id : "general");
        setMcpDetail(null);
        setProviderDetail(null);
      } else if (!visibleNav().some((item) => item.id === untrack(section))) {
        setSection("general");
      }
    },
  );

  // Save/restore focus across opens cleanly
  createEffect(
    () => ({ open: props.open, target: props.restoreFocusTarget }),
    ({ open, target }) => {
      if (open) {
        if (target) restoreTarget = target;
        else if (
          !wasOpen &&
          document.activeElement instanceof HTMLElement &&
          document.activeElement !== document.body
        ) {
          restoreTarget = document.activeElement;
        }
        wasOpen = true;
        return;
      }
      if (!wasOpen) return;
      wasOpen = false;
      setQuery("");
      setMcpDetail(null);
      setProviderDetail(null);
      const returnTo = restoreTarget;
      restoreTarget = null;
      if (returnTo?.isConnected) {
        window.requestAnimationFrame(() => returnTo.focus());
      }
    },
  );

  // Lazy notifications to host providers / MCP when those tabs become visible
  let mcpShownReported = false;
  createEffect(
    () => props.open && section() === "mcp" && Boolean(props.server?.mcpServers),
    (visible) => {
      if (visible === mcpShownReported) return;
      mcpShownReported = visible;
      if (visible) untrack(() => (props.onMcpShown ?? props.server?.onMcpSectionShown)?.());
    },
  );
  createEffect(
    () => props.open && section() === "providers" && props.server?.providers?.onShown !== undefined,
    (visible) => {
      if (visible) untrack(() => props.server?.providers?.onShown?.());
    },
  );

  // Active subpage breadcrumb shown in D0 64px top header
  const activeCrumb = (): { title: string; back: () => void } | null => {
    const current = section();
    if (current === "providers") return providerDetail();
    if (current === "mcp") return mcpDetail();
    if (current === "agents") return serverAgents()?.crumb() ?? null;
    return null;
  };

  function selectSection(next: UnifiedSettingsSectionId): void {
    setSection(next);
    setProviderDetail(null);
    setMcpDetail(null);
    if (bodyElement()) {
      const body = bodyElement();
      if (body) body.scrollTop = 0;
    }
  }

  // Cross-section search catalog
  const searchCatalog = createMemo((): readonly SearchCatalogEntry[] => {
    const nav = visibleNav();
    const visibleIds = new Set(nav.map((item) => item.id));
    const platform = props.personal.appInfo?.platform;
    const list: SearchCatalogEntry[] = [];

    const personalTabFor: Partial<Record<UnifiedSettingsSectionId, SettingsTab>> = {
      profile: "profile",
      general: "general",
      appearance: "appearance",
      notifications: "notifications",
      voice: "voice",
      "computer-use": "computer-use",
      updates: "updates",
      about: "about",
    };

    for (const navEntry of nav) {
      const personalTab = personalTabFor[navEntry.id];
      if (personalTab) {
        const meta = navItem(personalTab);
        for (const row of meta.rows) {
          if (!settingsRowShown(row, platform)) continue;
          list.push({
            id: `${navEntry.id}:${row.titleKey}`,
            section: navEntry.id,
            sectionLabel: navEntry.label,
            title: t(row.titleKey),
            description: row.descriptionKey ? t(row.descriptionKey) : "",
            rowKey: row.titleKey,
            icon: navEntry.icon,
          });
        }
        continue;
      }
      if (navEntry.id === "agents") {
        list.push({
          id: "agents:root",
          section: "agents",
          sectionLabel: navEntry.label,
          title: t("settings.agentDefaults.title"),
          description: t("settings.agentDefaults.description"),
          rowKey: "settings.agentDefaults.title",
          icon: navEntry.icon,
        });
        if (canSetTimezone()) {
          list.push({
            id: "agents:timezone",
            section: "agents",
            sectionLabel: navEntry.label,
            title: t("server.settings.timezone"),
            description: t("server.settings.timezoneDescription"),
            rowKey: "server.settings.timezone",
            icon: navEntry.icon,
          });
        }
        if (canSetTurnLimits()) {
          list.push({
            id: "agents:turnLimit",
            section: "agents",
            sectionLabel: navEntry.label,
            title: t("server.settings.turnLimit"),
            description: t("server.settings.turnLimitDescription"),
            rowKey: "server.settings.turnLimit",
            icon: navEntry.icon,
          });
        }
        if (canSetMemoryLimit()) {
          list.push({
            id: "agents:memoryLimit",
            section: "agents",
            sectionLabel: navEntry.label,
            title: t("server.settings.memoryLimit"),
            description: t("server.settings.memoryLimitDescription"),
            rowKey: "server.settings.memoryLimit",
            icon: navEntry.icon,
          });
        }
        if (canSetMemoryReview()) {
          list.push({
            id: "agents:memoryReview",
            section: "agents",
            sectionLabel: navEntry.label,
            title: t("server.settings.memoryReview"),
            description: t("server.settings.memoryReviewDescription"),
            rowKey: "server.settings.memoryReview",
            icon: navEntry.icon,
          });
        }
        if (canSetSkillLearning()) {
          list.push({
            id: "agents:skillLearning",
            section: "agents",
            sectionLabel: navEntry.label,
            title: t("server.settings.skillLearning"),
            description: t("server.settings.skillLearningDescription"),
            rowKey: "server.settings.skillLearning",
            icon: navEntry.icon,
          });
        }
        if (canSetBrowsingMemory()) {
          list.push({
            id: "agents:browsingMemory",
            section: "agents",
            sectionLabel: navEntry.label,
            title: t("server.settings.browsingMemory"),
            description: t("server.settings.browsingMemoryDescription"),
            rowKey: "server.settings.browsingMemory",
            icon: navEntry.icon,
          });
        }
        if (personalityOptions()) {
          list.push({
            id: "agents:personality",
            section: "agents",
            sectionLabel: navEntry.label,
            title: t("server.settings.personalityTitle"),
            description: t("server.settings.personalityDescription"),
            rowKey: "server.settings.personalityTitle",
            icon: Smile,
          });
        }
      } else if (navEntry.id === "phone-remote") {
        list.push(
          {
            id: "phone-remote:root",
            section: "phone-remote",
            sectionLabel: navEntry.label,
            title: t("phoneRemote.title"),
            description: t("phoneRemote.subtitle"),
            rowKey: "phoneRemote.title",
            icon: navEntry.icon,
          },
          {
            id: "phone-remote:enable",
            section: "phone-remote",
            sectionLabel: navEntry.label,
            title: t("phoneRemote.enableLabel"),
            description: t("phoneRemote.enableDescription"),
            rowKey: "phoneRemote.title",
            icon: navEntry.icon,
          },
          {
            id: "phone-remote:config",
            section: "phone-remote",
            sectionLabel: navEntry.label,
            title: t("phoneRemote.configTitle"),
            description: t("phoneRemote.relayUrlHint"),
            rowKey: "phoneRemote.title",
            icon: navEntry.icon,
          },
          {
            id: "phone-remote:pairing",
            section: "phone-remote",
            sectionLabel: navEntry.label,
            title: t("phoneRemote.pairingTitle"),
            description: t("phoneRemote.pairingDescription"),
            rowKey: "phoneRemote.title",
            icon: navEntry.icon,
          },
          {
            id: "phone-remote:devices",
            section: "phone-remote",
            sectionLabel: navEntry.label,
            title: t("phoneRemote.devicesTitle"),
            description: t("phoneRemote.devicesEmpty"),
            rowKey: "phoneRemote.title",
            icon: navEntry.icon,
          },
        );
      } else {
        list.push({
          id: `${navEntry.id}:root`,
          section: navEntry.id,
          sectionLabel: navEntry.label,
          title: navEntry.label,
          description: "",
          rowKey: `section:${navEntry.id}`,
          icon: navEntry.icon,
        });
      }
    }

    return list.filter((entry) => visibleIds.has(entry.section));
  });

  const searchResults = createMemo((): readonly SearchCatalogEntry[] => {
    const needle = query().trim().toLowerCase();
    if (!needle) return [];
    const ranked: Array<{ score: number; entry: SearchCatalogEntry }> = [];
    for (const entry of searchCatalog()) {
      const titleLower = entry.title.toLowerCase();
      const sectionLower = entry.sectionLabel.toLowerCase();
      const descLower = entry.description.toLowerCase();
      let score = -1;
      if (titleLower.startsWith(needle)) score = 0;
      else if (titleLower.includes(needle)) score = 1;
      else if (sectionLower.includes(needle)) score = 2;
      else if (descLower.includes(needle)) score = 3;
      if (score >= 0) ranked.push({ score, entry });
    }
    ranked.sort((a, b) => a.score - b.score || a.entry.title.localeCompare(b.entry.title));
    return ranked.slice(0, 12).map((item) => item.entry);
  });

  function navigateToSearchResult(entry: SearchCatalogEntry): void {
    selectSection(entry.section);
    setQuery("");
    if (highlightTimer !== undefined) window.clearTimeout(highlightTimer);
    window.requestAnimationFrame(() => {
      const container = bodyElement();
      if (!container) return;
      const target = container.querySelector<HTMLElement>(`[data-settings-row="${entry.rowKey}"]`);
      if (!target) return;
      target.scrollIntoView?.({ block: "center" });
      target.setAttribute("data-search-highlight", "true");
      const focusable = target.querySelector<HTMLElement>("button, input, select, [tabindex='0']");
      focusable?.focus({ preventScroll: true });
      highlightTimer = window.setTimeout(() => {
        target.removeAttribute("data-search-highlight");
      }, 1600);
    });
  }

  function updateSetting<Key extends keyof SettingsModalProps["value"]>(
    key: Key,
    value: SettingsModalProps["value"][Key],
  ): void {
    props.personal.onValueChange({ ...props.personal.value, [key]: value });
  }

  function updateSettings(patch: Partial<SettingsModalProps["value"]>): void {
    props.personal.onValueChange({ ...props.personal.value, ...patch });
  }

  const preferencesLoadError = () => (
    <Show when={props.personal.preferencesLoadFailed}>
      <Alert tone="danger" role="alert" report={{ operation: "settings", source: "system", cause_code: "unknown" }}>
        <AlertIcon>
          <TriangleAlert aria-hidden="true" />
        </AlertIcon>
        <AlertContent>
          <AlertDescription>{t("settings.preferences.loadFailed")}</AlertDescription>
        </AlertContent>
        <Show when={props.personal.onRetryPreferencesLoad}>
          {(retry) => (
            <AlertActions>
              <Button type="button" variant="outline" size="sm" onClick={() => retry()()}>
                {t("common.retry")}
              </Button>
            </AlertActions>
          )}
        </Show>
      </Alert>
    </Show>
  );

  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="d0-settings-backdrop">
          <Dialog.Content
            as="section"
            tabindex={-1}
            ref={(element) => setDialogElement(element)}
            class="d0-settings-dialog settings-modal"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              dialogElement()?.focus();
            }}
            onEscapeKeyDown={(event) => {
              if (query().trim().length > 0) {
                event.preventDefault();
                setQuery("");
                return;
              }
              const crumb = activeCrumb();
              if (crumb) {
                event.preventDefault();
                crumb.back();
              }
            }}
          >
            <header class="d0-settings-header">
              <Dialog.Title as="h2" class="d0-settings-title">
                <Show when={activeCrumb()} fallback={<span>{t("app.rail.settings")}</span>}>
                  {(crumb) => (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        class="d0-settings-crumb-root"
                        onClick={() => crumb().back()}
                      >
                        {navLabel(section())}
                      </Button>
                      <span class="d0-settings-crumb-sep" aria-hidden="true">
                        ›
                      </span>
                      <span class="d0-settings-crumb-leaf">{crumb().title}</span>
                    </>
                  )}
                </Show>
              </Dialog.Title>
              <IconButton label={t("common.close")} variant="ghost" onClick={props.onClose}>
                <X />
              </IconButton>
            </header>

            <div class="d0-settings-split">
              <aside class="d0-settings-sidebar">
                <div class="d0-settings-search-box">
                  <Search class="d0-settings-search-icon" aria-hidden="true" />
                  <Input
                    type="search"
                    size="sm"
                    class="d0-settings-search-input"
                    placeholder={t("app.settingsPage.searchPlaceholder")}
                    aria-label={t("app.settingsPage.search")}
                    value={query()}
                    onValueChange={setQuery}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.isComposing) {
                        const first = searchResults()[0];
                        if (first) {
                          event.preventDefault();
                          navigateToSearchResult(first);
                        }
                      }
                    }}
                  />
                  <Show when={query().length > 0}>
                    <IconButton
                      size="icon-xs"
                      variant="ghost"
                      class="d0-settings-search-clear"
                      label={t("common.close")}
                      onClick={() => setQuery("")}
                    >
                      <X />
                    </IconButton>
                  </Show>
                </div>

                <Show
                  when={query().trim().length === 0}
                  fallback={
                    <ul class="d0-settings-search-results" aria-label={t("app.settingsPage.results")}>
                      <Show
                        when={searchResults().length > 0}
                        fallback={
                          <li class="d0-settings-search-empty" role="status">
                            {t("app.settingsPage.noResults")}
                          </li>
                        }
                      >
                        <For each={searchResults()}>
                          {(entry) => {
                            const EntryIcon = entry.icon;
                            return (
                              <li>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  class="d0-settings-search-result"
                                  onClick={() => navigateToSearchResult(entry)}
                                >
                                  <EntryIcon aria-hidden="true" />
                                  <span class="d0-settings-search-result-text">
                                    <span class="d0-settings-search-result-path">
                                      <span class="d0-settings-search-result-section">{entry.sectionLabel} › </span>
                                      <span>{entry.title}</span>
                                    </span>
                                  </span>
                                </Button>
                              </li>
                            );
                          }}
                        </For>
                      </Show>
                    </ul>
                  }
                >
                  <nav class="d0-settings-nav" aria-label={t("app.rail.settings")}>
                    <For each={navGroups()}>
                      {(group, index) => (
                        <>
                          <Show when={index() > 0}>
                            <hr class="d0-settings-nav-divider" />
                          </Show>
                          <For each={group.items}>
                            {(item) => {
                              const NavIcon = item.icon;
                              const active = () => section() === item.id;
                              return (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  class="d0-settings-nav-item"
                                  aria-current={active() ? "page" : undefined}
                                  onClick={() => selectSection(item.id)}
                                >
                                  <NavIcon aria-hidden="true" />
                                  <span>{item.label}</span>
                                </Button>
                              );
                            }}
                          </For>
                        </>
                      )}
                    </For>
                  </nav>
                </Show>
              </aside>

              <main class="d0-settings-main">
                <div
                  ref={(element: HTMLElement) => setBodyElement(element)}
                  class={
                    section() === "usage"
                      ? "d0-settings-body d0-settings-usage-pane"
                      : section() === "profile"
                        ? "d0-settings-body d0-settings-profile-pane"
                        : "d0-settings-body"
                  }
                >
                  <div class={section() === "usage" ? "d0-settings-usage-pane" : "d0-settings-body-inner"}>
                    <Switch>
                      <Match when={section() === "profile"}>
                        <SettingsProfileTab
                          store={profile}
                          account={props.personal.account}
                          canListSessions={Boolean(props.personal.onListAccountSessions)}
                          canRevokeSession={Boolean(props.personal.onRevokeAccountSession)}
                          onSignOut={props.personal.onSignOut}
                          onRequestPasswordCode={props.personal.onRequestPasswordCode}
                          onSetPassword={props.personal.onSetPassword}
                          defaultPasswordExpanded={props.personal.defaultPasswordExpanded}
                        />
                      </Match>

                      <Match when={section() === "general"}>
                        {preferencesLoadError()}
                        <SettingsGeneralTab
                          value={props.personal.value}
                          variant={props.personal.appInfo?.variant ?? "production"}
                          platform={props.personal.appInfo?.platform}
                          onUpdateSetting={updateSetting}
                          onUpdateSettings={updateSettings}
                          selectMount={dialogElement()}
                        />
                      </Match>

                      <Match when={section() === "appearance"}>
                        <SettingsAppearanceTab
                          platform={props.personal.appInfo?.platform}
                          selectMount={dialogElement()}
                        />
                      </Match>

                      <Match when={section() === "notifications"}>
                        {preferencesLoadError()}
                        <SettingsNotificationsTab
                          value={props.personal.value}
                          onUpdateSetting={updateSetting}
                          onUpdateSettings={updateSettings}
                          onTestNotification={props.personal.onTestNotification}
                          onOpenNotificationSettings={
                            props.personal.appInfo?.platform === "darwin" ||
                            props.personal.appInfo?.platform === "win32"
                              ? props.personal.onOpenNotificationSettings
                              : undefined
                          }
                          levels={notificationLevels}
                          onSetServerLevel={(serverId, level) =>
                            props.personal.onSetServerNotificationLevel?.(serverId, level) ?? Promise.resolve()
                          }
                          onSetServerMuted={(serverId, muted, durationMs) =>
                            props.personal.onSetServerMuted?.(serverId, muted, durationMs) ?? Promise.resolve()
                          }
                          focusRequest={props.personal.notificationFocusRequest}
                          menuMount={dialogElement()}
                        />
                      </Match>

                      <Match when={section() === "voice"}>
                        <SettingsVoiceTab
                          store={voice}
                          selectMount={dialogElement()}
                          codexLiveAccess={props.personal.codexLiveAccess}
                          onConnectCodex={props.personal.onConnectCodex}
                        />
                      </Match>

                      <Match when={section() === "phone-remote"}>
                        <div class="d0-settings-row-anchor" data-settings-row="phoneRemote.title">
                          <PhoneRemoteSettingsSection />
                        </div>
                      </Match>

                      <Match when={section() === "providers" && props.server}>
                        {(serverProps) => (
                          <Show
                            when={serverProps().providers}
                            fallback={
                              <Alert>
                                <AlertIcon>
                                  <Sparkles />
                                </AlertIcon>
                                <AlertContent>
                                  <AlertDescription>
                                    {t("server.settings.providersSwitchNote", { name: serverProps().server.name })}
                                  </AlertDescription>
                                </AlertContent>
                                <Show when={serverProps().onSwitchToManageProviders}>
                                  <AlertActions>
                                    <Button
                                      type="button"
                                      size="sm"
                                      onClick={() => serverProps().onSwitchToManageProviders?.()}
                                    >
                                      {t("server.settings.providersSwitch")}
                                    </Button>
                                  </AlertActions>
                                </Show>
                              </Alert>
                            }
                          >
                            {(providers) => (
                              <HostProviderSettingsPanel
                                {...providers()}
                                hostName={hostName()}
                                selectMount={dialogElement()}
                                onDetailChange={setProviderDetail}
                                promptCache={promptCacheSource()}
                                claudeUserSetup={claudeUserSetupSource()}
                                claudeCompactWindow={claudeCompactWindowSource()}
                                modelVisibility={modelVisibilitySource()}
                                hostDefaultProvider={hostDefaultProviderSource()}
                              />
                            )}
                          </Show>
                        )}
                      </Match>

                      <Match when={section() === "mcp" && props.server?.mcpServers ? props.server : null}>
                        {(serverProps) => (
                          <Show when={serverProps().mcpServers}>
                            {(mcpServers) => (
                              <ServerMcpPanel
                                servers={mcpServers()}
                                canManage={canManageMcp()}
                                menuMount={dialogElement()}
                                loadError={serverProps().mcpLoadError}
                                toolRuntimeNote={serverProps().mcpToolRuntimeNote}
                                onRetryLoad={serverProps().onRetryMcpServers}
                                onDetailChange={setMcpDetail}
                                onSave={(config) => serverProps().onSaveMcpServer?.(config) ?? Promise.resolve()}
                                onRemove={(id) => serverProps().onRemoveMcpServer?.(id) ?? Promise.resolve()}
                                onSetEnabled={(id, enabled) =>
                                  serverProps().onSetMcpServerEnabled?.(id, enabled) ?? Promise.resolve()
                                }
                                onTest={(config) =>
                                  serverProps().onTestMcpServer?.(config) ??
                                  Promise.resolve({ toolCount: 0, error: t("mcp.panel.testUnavailable") })
                                }
                                signIn={serverProps().mcpSignIn}
                                signInRequest={serverProps().mcpSignInRequest}
                                onSignInRequestHandled={serverProps().onMcpSignInRequestHandled}
                                addRequest={serverProps().mcpAddRequest}
                                onAddRequestHandled={serverProps().onMcpAddRequestHandled}
                              />
                            )}
                          </Show>
                        )}
                      </Match>

                      <Match when={section() === "vault" && props.server?.vault ? props.server : null}>
                        {(serverProps) => (
                          <Show when={serverProps().vault}>
                            {(vault) => <ServerVaultPanel {...vault()} menuMount={dialogElement()} />}
                          </Show>
                        )}
                      </Match>

                      <Match when={section() === "agents" && props.server}>
                        {(serverProps) => (
                          <>
                            <Show when={serverAgents()}>
                              {(agents) => <Show when={agents().available()}>{agents().Panel()}</Show>}
                            </Show>
                            <Show when={hasHostRuntimeSettings()}>
                              <SettingsSection title={t("server.settings.agents")}>
                                <ItemGroup class="settings-modal-card">
                                  <Show when={canSetTimezone() && serverProps().hostTimezone}>
                                    {(options) => (
                                      <div class="d0-settings-row-anchor" data-settings-row="server.settings.timezone">
                                        <ServerTimezoneSetting
                                          {...options()}
                                          serverId={serverProps().server.id}
                                          disabled={Boolean(busy())}
                                          menuMount={dialogElement()}
                                          run={runHost}
                                        />
                                      </div>
                                    )}
                                  </Show>
                                  <Show when={canSetTurnLimits() && serverProps().hostTurnLimits}>
                                    {(options) => (
                                      <div class="d0-settings-row-anchor" data-settings-row="server.settings.turnLimit">
                                        <ServerTurnLimitsSetting
                                          {...options()}
                                          serverId={serverProps().server.id}
                                          disabled={Boolean(busy())}
                                          menuMount={dialogElement()}
                                          run={runHost}
                                        />
                                      </div>
                                    )}
                                  </Show>
                                  <Show when={canSetMemoryLimit() && serverProps().hostMemoryLimit}>
                                    {(options) => (
                                      <div
                                        class="d0-settings-row-anchor"
                                        data-settings-row="server.settings.memoryLimit"
                                      >
                                        <ServerMemoryLimitSetting
                                          {...options()}
                                          serverId={serverProps().server.id}
                                          disabled={Boolean(busy())}
                                          menuMount={dialogElement()}
                                          run={runHost}
                                        />
                                      </div>
                                    )}
                                  </Show>
                                  <Show when={canSetMemoryReview() && serverProps().memoryReview}>
                                    {(options) => (
                                      <div
                                        class="d0-settings-row-anchor"
                                        data-settings-row="server.settings.memoryReview"
                                      >
                                        <ServerMemoryReviewSetting
                                          {...options()}
                                          serverId={serverProps().server.id}
                                          disabled={Boolean(busy())}
                                          menuMount={dialogElement()}
                                          run={runHost}
                                        />
                                      </div>
                                    )}
                                  </Show>
                                  <Show when={canSetSkillLearning() && serverProps().skillLearning}>
                                    {(options) => (
                                      <div
                                        class="d0-settings-row-anchor"
                                        data-settings-row="server.settings.skillLearning"
                                      >
                                        <ServerSkillLearningSetting
                                          {...options()}
                                          serverId={serverProps().server.id}
                                          disabled={Boolean(busy())}
                                          menuMount={dialogElement()}
                                          run={runHost}
                                        />
                                      </div>
                                    )}
                                  </Show>
                                  <Show when={canSetBrowsingMemory() && serverProps().browsingMemory}>
                                    {(options) => (
                                      <div
                                        class="d0-settings-row-anchor"
                                        data-settings-row="server.settings.browsingMemory"
                                      >
                                        <ServerBrowsingMemorySetting
                                          {...options()}
                                          serverId={serverProps().server.id}
                                          disabled={Boolean(busy())}
                                          run={runHost}
                                        />
                                      </div>
                                    )}
                                  </Show>
                                </ItemGroup>
                              </SettingsSection>
                            </Show>
                            <Show when={personalityOptions()}>
                              {(personality) => (
                                <SettingsSection title={t("server.settings.personalityTitle")}>
                                  <ItemGroup class="settings-modal-card">
                                    <div
                                      class="d0-settings-row-anchor"
                                      data-settings-row="server.settings.personalityTitle"
                                    >
                                      <ServerPersonalitySetting
                                        {...personality()}
                                        serverId={serverProps().server.id}
                                        disabled={Boolean(busy())}
                                        menuMount={dialogElement()}
                                        run={runHost}
                                      />
                                    </div>
                                  </ItemGroup>
                                </SettingsSection>
                              )}
                            </Show>
                          </>
                        )}
                      </Match>

                      <Match
                        when={section() === "browser-profiles" && props.server?.browserProfiles ? props.server : null}
                      >
                        {(serverProps) => (
                          <Show when={serverProps().browserProfiles}>
                            {(browserProfiles) => (
                              <ServerBrowserProfilesPanel {...browserProfiles()} menuMount={dialogElement()} />
                            )}
                          </Show>
                        )}
                      </Match>

                      <Match when={section() === "usage" && props.server}>
                        {(serverProps) =>
                          props.renderUsage?.({
                            serverId: serverProps().server.id,
                            hostName: serverProps().server.name,
                            onBack: () => selectSection("general"),
                          })
                        }
                      </Match>

                      <Match when={section() === "storage" && props.server?.storage ? props.server : null}>
                        {(serverProps) => (
                          <Show when={serverProps().storage}>
                            {(storage) => (
                              <ServerStoragePanel
                                serverId={serverProps().server.id}
                                members={serverProps().members}
                                {...storage()}
                                canManage={canManageStorage(serverProps().server)}
                                backgroundProcesses={serverHasBackgroundProcesses(serverProps().server)}
                              />
                            )}
                          </Show>
                        )}
                      </Match>

                      <Match when={section() === "computer-use"}>
                        <ComputerUseSetup variant="settings" />
                      </Match>

                      <Match when={section() === "updates"}>
                        <Show
                          when={personalUpdatesShown()}
                          fallback={
                            <Show when={props.server?.hostUpdate ? props.server : null}>
                              {(serverProps) => (
                                <Show when={serverProps().hostUpdate}>
                                  {(hostUpdate) => (
                                    <ServerUpdatePanel
                                      {...hostUpdate()}
                                      serverId={serverProps().server.id}
                                      hostName={serverProps().server.name}
                                      actionsAvailable={actionsAvailable()}
                                    />
                                  )}
                                </Show>
                              )}
                            </Show>
                          }
                        >
                          {preferencesLoadError()}
                          <SettingsUpdatesTab
                            store={updates}
                            onOpenWhatsNew={props.personal.onOpenWhatsNew}
                            value={props.personal.value}
                            onUpdateSetting={updateSetting}
                            selectMount={dialogElement()}
                          />
                        </Show>
                      </Match>

                      <Match when={section() === "about"}>
                        <SettingsAboutTab
                          appInfo={props.personal.appInfo}
                          onOpenWhatsNew={
                            !PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.changelog !== null
                              ? props.personal.onOpenWhatsNew
                              : undefined
                          }
                          onOpenChangelog={
                            props.personal.onOpenExternal &&
                            (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.changelog !== null)
                              ? () => props.personal.onOpenExternal?.("changelog")
                              : undefined
                          }
                          onOpenGuides={
                            props.personal.onOpenExternal && (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.guides !== null)
                              ? () => props.personal.onOpenExternal?.("guides")
                              : undefined
                          }
                        />
                      </Match>
                    </Switch>
                  </div>
                </div>

                <Show when={section() === "mcp" ? mcpDetail() : null}>
                  {(detail) => (
                    <SaveBarDock value={detail().saveBar()}>
                      {(bar) => (
                        <section class="settings-modal-save-bar" aria-label={t("server.settings.unsavedMcpChanges")}>
                          <Show
                            when={bar().failed}
                            fallback={
                              <Text variant="caption" tone="muted">
                                {bar().message}
                              </Text>
                            }
                          >
                            <Text variant="caption" tone="danger" role="alert">
                              {bar().message}
                            </Text>
                          </Show>
                          <div class="settings-modal-save-actions">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={bar().resetDisabled}
                              onClick={detail().reset}
                            >
                              {t("server.settings.reset")}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="default"
                              loading={bar().saving}
                              loadingLabel={t("common.saving")}
                              disabled={bar().saveDisabled}
                              onClick={detail().save}
                            >
                              {t("common.save")}
                            </Button>
                          </div>
                        </section>
                      )}
                    </SaveBarDock>
                  )}
                </Show>
              </main>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
