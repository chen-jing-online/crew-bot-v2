import { agentStepActivity } from "@crewbot/contracts/ipc";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@crewbot/contracts/team-api-routes";
import { teamCapabilitiesForProtocol } from "@crewbot/contracts/team-protocol/current";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@crewbot/contracts/team-protocol/v1";
import { TEAM_PROTOCOL_V9 } from "@crewbot/contracts/team-protocol/v9";
import { formatLocale, loadLocale, resolveLocale, translateFor } from "@crewbot/i18n";
import { fromB64u } from "@crewbot/phone-e2e";
import { Button, Heading, Monitor, NotificationObserver, Text, Toaster } from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { Dynamic } from "@solidjs/web";
import { createEffect, createSignal, onSettled, Show } from "solid-js";
import { reportNotification } from "../../error-reports";
import { StaticI18nProvider } from "../../i18n-context";
import type { WebWorkspace } from "../web-client/WebWorkspace";
import { createWebAppearancePreference } from "../web-client/web-appearance-preference";
import { createWebLanguagePreference } from "../web-client/web-language-preference";
import { createPhoneWebWorkspaceRuntime } from "../web-client/web-phone-runtime";
import {
  PhoneAttentionBanner,
  type PhoneBrowserTakeoverItem,
  type PhonePendingApprovalItem,
  type PhonePendingQuestionItem,
  type PhonePushPromptState,
  type PhoneWorkingAgentItem,
} from "./PhoneAttentionBanner";
import { PhoneBrowserLiveModal } from "./PhoneBrowserLiveModal";
import { PhonePairPage } from "./PhonePairPage";
import { PhoneStatusBar } from "./PhoneStatusBar";
import { PhoneVoiceHoldButton } from "./PhoneVoiceHoldButton";
import type { ActivePcmAudioCapture, StartPcmAudioCaptureOptions } from "./pcm-recorder.worklet";
import {
  defaultWebDeviceName,
  detectClientDeviceType,
  detectClientOs,
  extractAndStripPairingFragment,
  type PairedHostCredentials,
  readStoredHostsState,
  removeStoredHostCredentials,
  saveStoredHostCredentials,
  setActiveStoredHostId,
  type WindowLocationHistory,
} from "./phone-credentials";
import { type PairErrorKind, PhonePairError, type RelayLinkFactory, redeemPairingPayload } from "./phone-pairing";
import { type DecodedPhoneEvent, PhoneSseStream } from "./phone-sse";
import { type PhoneChannelState, PhoneTransport } from "./phone-transport";
import { createWebDesktopNotifier, type NotificationConstructorLike } from "./web-desktop-notify";
import {
  type BroadcastChannelLike,
  createWebTabLock,
  type WebLockManagerLike,
  type WebTabLockController,
} from "./web-tab-lock";

let workspaceImport: Promise<typeof WebWorkspace> | null = null;
function loadWorkspace(): Promise<typeof WebWorkspace> {
  if (!workspaceImport) {
    workspaceImport = import("../web-client/WebWorkspace").then((module) => module.WebWorkspace);
    workspaceImport.catch(() => {
      workspaceImport = null;
    });
  }
  return workspaceImport;
}

/**
 * Safe placeholder for cloud `/api/browser/*` calls when running in standalone paired mode
 * (mobile/web client talks directly to the paired desktop host via `PhoneTransport`, never cloud auth).
 */
const standaloneAccountFetch: typeof fetch = async () =>
  new Response(JSON.stringify({ error: { code: "not_applicable", message: "Standalone mobile session" } }), {
    status: 404,
    headers: { "Content-Type": "application/json" },
  });

const PHONE_NOTIFY_TOKEN_STORAGE_KEY = "crewbot.phone.notifyToken.v1";
const SELF_REVOKE_FLUSH_TIMEOUT_MS = 400;

interface TrackedApproval extends PhonePendingApprovalItem {
  readonly rawRequestId: string | number;
}

interface TrackedQuestion extends PhonePendingQuestionItem {
  readonly rawRequestId: string | number;
}

interface TrackedTakeover extends PhoneBrowserTakeoverItem {
  readonly rawRequestId?: string | number;
}

export interface ServiceWorkerPushSubscriptionLike {
  readonly endpoint: string;
  toJSON?(): unknown;
}

export interface ServiceWorkerRegistrationLike {
  readonly pushManager?: {
    getSubscription(): Promise<ServiceWorkerPushSubscriptionLike | null>;
    subscribe(options: {
      readonly userVisibleOnly: boolean;
      readonly applicationServerKey: Uint8Array<ArrayBuffer>;
    }): Promise<ServiceWorkerPushSubscriptionLike>;
  };
}

export interface ServiceWorkerContainerLike {
  register(scriptURL: string): Promise<ServiceWorkerRegistrationLike>;
  getRegistration?(): Promise<ServiceWorkerRegistrationLike | undefined>;
  addEventListener?(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener?(type: "message", listener: (event: MessageEvent) => void): void;
}

export interface WebNotificationPermissionPort {
  readonly permission: NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
}

export interface PhonePwaAppProps {
  /** Test seam for injecting fetch / RelayLink / location / origin / workspace / SW / voice / locks / notifications. */
  fetchImpl?: typeof fetch;
  createRelayLink?: RelayLinkFactory;
  locationTarget?: WindowLocationHistory;
  currentOrigin?: string;
  workspaceComponent?: typeof WebWorkspace;
  serviceWorkerContainer?: ServiceWorkerContainerLike | null;
  notificationPort?: WebNotificationPermissionPort | null;
  NotificationImpl?: NotificationConstructorLike | null;
  webLocks?: WebLockManagerLike | null;
  createBroadcastChannel?: (name: string) => BroadcastChannelLike | null;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  startVoiceCapture?: (options: StartPcmAudioCaptureOptions) => Promise<ActivePcmAudioCapture>;
}

function teamProtocolHeaders(): Record<string, string> {
  return {
    [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V9),
    [TEAM_APP_VERSION_HEADER]: "mobile-pwa",
    [TEAM_CAPABILITIES_HEADER]: teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9).join(","),
  };
}

function parseAgentIdFromHash(hash: string): string | null {
  const match = /^#\/agent\/([^/?#]+)/u.exec(hash.trim());
  if (!match?.[1]) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return match[1].trim() || null;
  }
}

function resolveBrowserSwContainer(override?: ServiceWorkerContainerLike | null): ServiceWorkerContainerLike | null {
  if (override !== undefined) return override;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || !navigator.serviceWorker) {
    return null;
  }
  return navigator.serviceWorker;
}

function resolveNotificationPort(
  override?: WebNotificationPermissionPort | null,
): WebNotificationPermissionPort | null {
  if (override !== undefined) return override;
  if (typeof window === "undefined" || !("Notification" in window) || typeof Notification === "undefined") {
    return null;
  }
  return Notification;
}

function TabLockOverlay(props: { hostName: string; takingOver: boolean; onTakeOver: () => void }) {
  const { t } = useText();
  return (
    <section class="phone-tab-lock-screen" aria-label={t("phonePwa.tabLock.title")}>
      <div class="phone-tab-lock-card">
        <span class="phone-tab-lock-icon" aria-hidden="true">
          <Monitor size={24} />
        </span>
        <Heading as="h2" size="md" class="phone-tab-lock-title">
          {t("phonePwa.tabLock.title")}
        </Heading>
        <Text as="p" variant="body-sm" tone="secondary" class="phone-tab-lock-description">
          {t("phonePwa.tabLock.description", { name: props.hostName })}
        </Text>
        <Button type="button" loading={props.takingOver} onClick={() => props.onTakeOver()}>
          {t("phonePwa.tabLock.takeOver")}
        </Button>
      </div>
    </section>
  );
}

export function PhonePwaApp(props: PhonePwaAppProps = {}) {
  const languagePreference = createWebLanguagePreference();
  const appearancePreference = createWebAppearancePreference();

  const [hosts, setHosts] = createSignal<PairedHostCredentials[]>([]);
  const [credentials, setCredentials] = createSignal<PairedHostCredentials | null>(null);
  const [addingHost, setAddingHost] = createSignal(false);
  const [tabLocked, setTabLocked] = createSignal(false);
  const [takingOverTab, setTakingOverTab] = createSignal(false);
  const [channelState, setChannelState] = createSignal<PhoneChannelState>("connecting");
  const [autoPairing, setAutoPairing] = createSignal(false);
  const [autoPairingHostName, setAutoPairingHostName] = createSignal<string | null>(null);
  const [revoked, setRevoked] = createSignal(false);
  const [startupError, setStartupError] = createSignal<PairErrorKind | "invalid_link" | null>(null);
  const [workspaceView, setWorkspaceView] = createSignal<{ component: typeof WebWorkspace } | null>(
    props.workspaceComponent ? { component: props.workspaceComponent } : null,
  );
  const [transportInstance, setTransportInstance] = createSignal<PhoneTransport | null>(null);

  const [selectedAgentId, setSelectedAgentId] = createSignal<string | null>(null);
  const [knownAgentIds, setKnownAgentIds] = createSignal<string[]>([]);
  const [pendingApprovals, setPendingApprovals] = createSignal<TrackedApproval[]>([]);
  const [pendingQuestions, setPendingQuestions] = createSignal<TrackedQuestion[]>([]);
  const [browserTakeovers, setBrowserTakeovers] = createSignal<TrackedTakeover[]>([]);
  const [workingAgents, setWorkingAgents] = createSignal<PhoneWorkingAgentItem[]>([]);
  const [busyApprovalIds, setBusyApprovalIds] = createSignal<ReadonlySet<string>>(new Set<string>());
  const [liveBrowserTabId, setLiveBrowserTabId] = createSignal<string | null>(null);
  const [showPushPrompt, setShowPushPrompt] = createSignal(false);
  const [pushState, setPushState] = createSignal<PhonePushPromptState>("prompt");

  const agentNameById = new Map<string, string>();
  let standaloneSse: PhoneSseStream | null = null;
  let unsubscribeChannelReady: (() => void) | null = null;
  let activeTabLock: WebTabLockController | null = null;
  let connectGeneration = 0;
  let swRegistrationPromise: Promise<ServiceWorkerRegistrationLike | null> | null = null;
  let rootRef: HTMLDivElement | undefined;
  let disposed = false;

  const activeLocale = () =>
    resolveLocale(languagePreference.language(), typeof navigator === "undefined" ? "en" : navigator.language);

  const webDesktopNotifier = createWebDesktopNotifier({
    ...(props.NotificationImpl !== undefined ? { NotificationImpl: props.NotificationImpl } : {}),
    onNavigate: (agentId, hash) => {
      navigateToAgent(agentId, hash, true);
    },
  });

  createEffect(activeLocale, (locale) => {
    void loadLocale(locale).catch(() => undefined);
  });

  createEffect(
    () => pendingApprovals().length + pendingQuestions().length + browserTakeovers().length,
    (unreadCount) => {
      webDesktopNotifier.syncTitle(unreadCount);
    },
  );

  function lookupAgentName(agentId: string): string {
    return agentNameById.get(agentId) ?? agentId;
  }

  function resetPocketState(): void {
    agentNameById.clear();
    setKnownAgentIds([]);
    setPendingApprovals([]);
    setPendingQuestions([]);
    setBrowserTakeovers([]);
    setWorkingAgents([]);
    setBusyApprovalIds(new Set<string>());
    setLiveBrowserTabId(null);
    setShowPushPrompt(false);
    setPushState("prompt");
    webDesktopNotifier.reset();
  }

  function clearStoredNotifyToken(): void {
    try {
      localStorage.removeItem(PHONE_NOTIFY_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage access errors in private browsing.
    }
  }

  function navigateToAgent(agentId: string, rawHash?: string, updateHistory = true): void {
    const cleanId = agentId.trim();
    if (!cleanId) return;
    setSelectedAgentId(cleanId);
    if (!updateHistory || typeof window === "undefined") return;
    const creds = credentials();
    const prevState = isDynamicRecord(window.history?.state) ? window.history.state : {};
    const nextState = creds
      ? {
          ...prevState,
          crewbotChat: { hostId: creds.hostId, kind: "agent", id: cleanId },
        }
      : prevState;
    const targetHash = rawHash?.trim().startsWith("#/") ? rawHash.trim() : `#/agent/${encodeURIComponent(cleanId)}`;
    try {
      window.history?.pushState?.(nextState, "", targetHash);
      window.dispatchEvent?.(new PopStateEvent("popstate", { state: nextState }));
    } catch {
      // Ignore history mutation errors in restricted sandboxes.
    }
  }

  function applyPocketEvent(event: DecodedPhoneEvent): void {
    if (disposed) return;
    const t = translateFor(activeLocale());

    if (event.type === "runtime-snapshot") {
      const snap = event.snapshot;
      const ids: string[] = [];
      for (const agent of snap.agents) {
        ids.push(agent.id);
        if (agent.name.trim()) agentNameById.set(agent.id, agent.name.trim());
      }
      if (ids.length > 0) setKnownAgentIds(ids);

      setPendingApprovals(
        snap.pendingApprovals.map((item) => ({
          id: String(item.requestId),
          rawRequestId: item.requestId,
          agentId: item.agentId,
          agentName: lookupAgentName(item.agentId),
          title: item.command ?? item.reason ?? item.kind,
        })),
      );
      setPendingQuestions(
        snap.pendingPrompts.map((item) => ({
          id: String(item.requestId),
          rawRequestId: item.requestId,
          agentId: item.agentId,
          agentName: lookupAgentName(item.agentId),
          prompt: item.questions[0]?.question ?? "",
        })),
      );
      setBrowserTakeovers(
        snap.pendingBrowserTakeovers.map((item) => ({
          rawRequestId: item.requestId,
          agentId: item.agentId,
          agentName: lookupAgentName(item.agentId),
          tabId: item.tabId,
        })),
      );
      const workByAgent = new Map<string, string>();
      for (const workItem of snap.work) {
        if (workItem.status === "running" && workItem.text.trim()) {
          workByAgent.set(workItem.agentId, workItem.text.trim());
        }
      }
      const seenActive = new Set<string>();
      const nextWorking: PhoneWorkingAgentItem[] = [];
      for (const turn of snap.activeTurns) {
        if (seenActive.has(turn.agentId)) continue;
        seenActive.add(turn.agentId);
        const stepSummary = workByAgent.get(turn.agentId);
        nextWorking.push({
          agentId: turn.agentId,
          agentName: lookupAgentName(turn.agentId),
          ...(stepSummary ? { stepSummary } : {}),
        });
      }
      setWorkingAgents(nextWorking);
      return;
    }

    if (event.type === "agents-changed") {
      const ids: string[] = [];
      for (const agent of event.agents) {
        ids.push(agent.id);
        if (agent.name.trim()) agentNameById.set(agent.id, agent.name.trim());
      }
      setKnownAgentIds(ids);
      return;
    }

    if (event.type === "approval") {
      const id = String(event.approval.requestId);
      const entry: TrackedApproval = {
        id,
        rawRequestId: event.approval.requestId,
        agentId: event.approval.agentId,
        agentName: lookupAgentName(event.approval.agentId),
        title: event.approval.command ?? event.approval.reason ?? event.approval.kind,
      };
      setPendingApprovals((prev) => [...prev.filter((item) => item.id !== id), entry]);
      webDesktopNotifier.notifyIfHidden({
        kind: "approval",
        dedupeKey: `approval:${id}`,
        title: t("phonePwa.notify.approvalTitle", { agent: entry.agentName }),
        ...(entry.title ? { body: entry.title } : {}),
        agentId: entry.agentId,
      });
      return;
    }

    if (event.type === "prompt") {
      const id = String(event.requestId);
      const entry: TrackedQuestion = {
        id,
        rawRequestId: event.requestId,
        agentId: event.agentId,
        agentName: lookupAgentName(event.agentId),
        prompt: event.questions[0]?.question ?? "",
      };
      setPendingQuestions((prev) => [...prev.filter((item) => item.id !== id), entry]);
      webDesktopNotifier.notifyIfHidden({
        kind: "question",
        dedupeKey: `question:${id}`,
        title: t("phonePwa.notify.questionTitle", { agent: entry.agentName }),
        ...(entry.prompt ? { body: entry.prompt } : {}),
        agentId: entry.agentId,
      });
      return;
    }

    if (event.type === "agent-input-resolved") {
      const id = String(event.requestId);
      if (event.kind === "approval") {
        setPendingApprovals((prev) => prev.filter((item) => item.id !== id));
        webDesktopNotifier.clearDedupeKey(`approval:${id}`);
      } else if (event.kind === "prompt") {
        setPendingQuestions((prev) => prev.filter((item) => item.id !== id));
        webDesktopNotifier.clearDedupeKey(`question:${id}`);
      }
      return;
    }

    if (event.type === "browser-takeover-requested") {
      const reqId = event.request.requestId;
      const entry: TrackedTakeover = {
        rawRequestId: reqId,
        agentId: event.request.agentId,
        agentName: lookupAgentName(event.request.agentId),
        tabId: event.request.tabId,
      };
      setBrowserTakeovers((prev) => [
        ...prev.filter((item) => item.tabId !== entry.tabId && String(item.rawRequestId ?? "") !== String(reqId)),
        entry,
      ]);
      webDesktopNotifier.notifyIfHidden({
        kind: "takeover",
        dedupeKey: `takeover:${String(reqId)}`,
        title: t("phonePwa.notify.takeoverTitle", { agent: entry.agentName }),
        agentId: entry.agentId,
      });
      return;
    }

    if (event.type === "browser-takeover-resolved") {
      const reqId = String(event.requestId);
      setBrowserTakeovers((prev) => prev.filter((item) => String(item.rawRequestId ?? "") !== reqId));
      webDesktopNotifier.clearDedupeKey(`takeover:${reqId}`);
      return;
    }

    if (event.type === "turn-started") {
      setWorkingAgents((prev) => {
        if (prev.some((item) => item.agentId === event.agentId)) return prev;
        return [...prev, { agentId: event.agentId, agentName: lookupAgentName(event.agentId) }];
      });
      return;
    }

    if (event.type === "turn-progress") {
      const stepSummary = agentStepActivity(event.activity);
      setWorkingAgents((prev) => {
        const exists = prev.some((item) => item.agentId === event.agentId);
        if (!exists) {
          return [
            ...prev,
            {
              agentId: event.agentId,
              agentName: lookupAgentName(event.agentId),
              ...(stepSummary ? { stepSummary } : {}),
            },
          ];
        }
        return prev.map((item) =>
          item.agentId === event.agentId ? { ...item, ...(stepSummary ? { stepSummary } : {}) } : item,
        );
      });
      return;
    }

    if (event.type === "turn-completed") {
      setWorkingAgents((prev) => prev.filter((item) => item.agentId !== event.agentId));
    }
  }

  async function refreshAgentRoster(transport: PhoneTransport): Promise<string[]> {
    try {
      const response = await transport.fetch(TEAM_API_ROUTES.agents.all, {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...teamProtocolHeaders(),
        },
      });
      if (!response.ok) return knownAgentIds();
      const raw = await response.json().catch(() => null);
      if (!Array.isArray(raw)) return knownAgentIds();
      const ids: string[] = [];
      for (const item of raw) {
        if (isDynamicRecord(item) && isString(item.id) && item.id.trim()) {
          const id = item.id.trim();
          ids.push(id);
          if (isString(item.name) && item.name.trim()) {
            agentNameById.set(id, item.name.trim());
          }
        }
      }
      if (!disposed && ids.length > 0) {
        setKnownAgentIds(ids);
      }
      return ids;
    } catch {
      return knownAgentIds();
    }
  }

  async function syncPushOptInStatus(): Promise<void> {
    const swContainer = resolveBrowserSwContainer(props.serviceWorkerContainer);
    const notif = resolveNotificationPort(props.notificationPort);
    const hasPushApi =
      Boolean(swContainer) &&
      Boolean(notif) &&
      (props.serviceWorkerContainer !== undefined || (typeof window !== "undefined" && "PushManager" in window));
    if (!hasPushApi || !swContainer || !notif) {
      setShowPushPrompt(false);
      return;
    }
    if (notif.permission === "denied") {
      setShowPushPrompt(false);
      return;
    }
    if (notif.permission === "granted") {
      try {
        const reg = (await swContainer.getRegistration?.()) ?? (await (swRegistrationPromise ?? Promise.resolve(null)));
        const existingSub = await reg?.pushManager?.getSubscription();
        if (existingSub) {
          setPushState("enabled");
          setShowPushPrompt(false);
          return;
        }
      } catch {
        // Fall through to show opt-in prompt.
      }
    }
    if (!disposed) {
      setPushState("prompt");
      setShowPushPrompt(true);
    }
  }

  async function handleEnablePush(transport: PhoneTransport): Promise<void> {
    const swContainer = resolveBrowserSwContainer(props.serviceWorkerContainer);
    const notif = resolveNotificationPort(props.notificationPort);
    const hasPushApi =
      Boolean(swContainer) &&
      Boolean(notif) &&
      (props.serviceWorkerContainer !== undefined || (typeof window !== "undefined" && "PushManager" in window));
    if (!hasPushApi || !swContainer || !notif) {
      setPushState("unsupported");
      setShowPushPrompt(true);
      return;
    }

    try {
      const permission = notif.permission === "granted" ? "granted" : await notif.requestPermission();
      if (permission !== "granted") {
        setShowPushPrompt(false);
        return;
      }

      const vapidRes = await transport.fetch("/api/phone-remote/push/vapid-public-key", { method: "GET" });
      if (!vapidRes.ok) return;
      const vapidJson = await vapidRes.json().catch(() => null);
      const publicKey = isDynamicRecord(vapidJson) && isString(vapidJson.publicKey) ? vapidJson.publicKey.trim() : "";
      const appServerKey = publicKey ? fromB64u(publicKey) : null;
      if (!appServerKey) return;

      const reg =
        (await swContainer.getRegistration?.()) ??
        (await (swRegistrationPromise ?? swContainer.register("./sw.js").catch(() => null)));
      if (!reg?.pushManager) {
        setPushState("unsupported");
        setShowPushPrompt(true);
        return;
      }

      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        }));
      const subPayload = typeof sub.toJSON === "function" ? sub.toJSON() : { endpoint: sub.endpoint };

      const saveRes = await transport.fetch("/api/phone-remote/push/web-subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subPayload),
      });
      if (!saveRes.ok) return;

      const tokenRes = await transport.fetch("/api/phone-remote/push/token", { method: "POST" }).catch(() => null);
      if (tokenRes?.ok) {
        const tokenJson = await tokenRes.json().catch(() => null);
        if (isDynamicRecord(tokenJson) && isString(tokenJson.notifyToken)) {
          try {
            localStorage.setItem(PHONE_NOTIFY_TOKEN_STORAGE_KEY, tokenJson.notifyToken);
          } catch {
            // Ignore storage write errors.
          }
        }
      }

      if (!disposed) {
        setPushState("enabled");
        setShowPushPrompt(true);
      }
    } catch {
      if (!disposed) {
        setPushState("unsupported");
        setShowPushPrompt(true);
      }
    }
  }

  async function handleApprovalDecision(
    transport: PhoneTransport,
    item: PhonePendingApprovalItem,
    decision: "accept" | "decline",
  ): Promise<void> {
    const tracked = pendingApprovals().find((entry) => entry.id === item.id);
    const requestId = tracked ? tracked.rawRequestId : item.id;
    setBusyApprovalIds((prev) => {
      const next = new Set(prev);
      next.add(item.id);
      return next;
    });
    try {
      const response = await transport.fetch(TEAM_API_ROUTES.respond.approval, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...teamProtocolHeaders(),
        },
        body: JSON.stringify({ requestId, decision }),
      });
      if (response.ok && !disposed) {
        setPendingApprovals((prev) => prev.filter((entry) => entry.id !== item.id));
        webDesktopNotifier.clearDedupeKey(`approval:${item.id}`);
      }
    } finally {
      if (!disposed) {
        setBusyApprovalIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
    }
  }

  function resolveActiveAgentId(): string | null {
    if (typeof window !== "undefined" && isDynamicRecord(window.history?.state)) {
      const chat = window.history.state.crewbotChat;
      if (isDynamicRecord(chat) && chat.kind === "agent" && isString(chat.id) && chat.id.trim()) {
        return chat.id.trim();
      }
    }
    const explicit = selectedAgentId();
    if (explicit) return explicit;
    if (typeof window !== "undefined" && window.location?.hash) {
      const fromHash = parseAgentIdFromHash(window.location.hash);
      if (fromHash) return fromHash;
    }
    return knownAgentIds()[0] ?? null;
  }

  async function handleVoiceTranscript(transport: PhoneTransport, text: string): Promise<void> {
    const cleanText = text.trim();
    if (!cleanText) return;
    let targetAgentId = resolveActiveAgentId();
    if (!targetAgentId) {
      const roster = await refreshAgentRoster(transport);
      targetAgentId = roster[0] ?? null;
    }
    if (!targetAgentId) {
      await navigator.clipboard?.writeText(cleanText).catch(() => undefined);
      return;
    }
    await transport
      .fetch(TEAM_API_ROUTES.agent.messages(targetAgentId), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...teamProtocolHeaders(),
        },
        body: JSON.stringify({
          text: cleanText,
          attachmentDraftIds: [],
          replyToMessageId: null,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      })
      .catch(() => undefined);
  }

  function disposeTabLock(): void {
    activeTabLock?.dispose();
    activeTabLock = null;
  }

  function teardownTransport(closeCurrent = true): PhoneTransport | null {
    unsubscribeChannelReady?.();
    unsubscribeChannelReady = null;
    standaloneSse?.stop();
    standaloneSse = null;
    const current = transportInstance();
    if (current) {
      setTransportInstance(null);
      if (closeCurrent) current.close();
    }
    resetPocketState();
    return current;
  }

  function sendBestEffortSelfRevoke(transport: PhoneTransport, closeAfter: boolean): void {
    const revokePromise = transport
      .fetch("/api/phone-remote/devices/self-revoke", { method: "POST" })
      .catch(() => undefined);
    if (!closeAfter) return;
    void Promise.race([
      revokePromise,
      new Promise<void>((resolve) => {
        setTimeout(resolve, SELF_REVOKE_FLUSH_TIMEOUT_MS);
      }),
    ]).finally(() => {
      transport.close();
    });
  }

  function handleRevoked(revokedHostId: string, sourceTransport: PhoneTransport): void {
    if (disposed || transportInstance() !== sourceTransport) return;
    connectGeneration += 1;
    teardownTransport(true);
    disposeTabLock();
    const remaining = removeStoredHostCredentials(revokedHostId);
    setHosts(remaining.hosts);
    clearStoredNotifyToken();
    setCredentials(null);
    setAddingHost(false);
    setTabLocked(false);
    setChannelState("revoked");
    setRevoked(true);
    setStartupError(null);
  }

  function handleUnpair(): void {
    const currentCreds = credentials();
    connectGeneration += 1;
    const oldTransport = teardownTransport(false);
    disposeTabLock();
    if (oldTransport) {
      sendBestEffortSelfRevoke(oldTransport, true);
    }
    clearStoredNotifyToken();

    if (!currentCreds) {
      setCredentials(null);
      setAddingHost(false);
      setTabLocked(false);
      setChannelState("offline");
      setRevoked(false);
      setStartupError(null);
      return;
    }

    const remaining = removeStoredHostCredentials(currentCreds.hostId);
    setHosts(remaining.hosts);
    setAddingHost(false);
    setTabLocked(false);
    setRevoked(false);
    setStartupError(null);

    if (remaining.activeHost) {
      void enterPairedWorkspace(remaining.activeHost, false);
    } else {
      setCredentials(null);
      setChannelState("offline");
    }
  }

  async function startTransportForHost(next: PairedHostCredentials, generation: number): Promise<void> {
    if (disposed || generation !== connectGeneration) return;
    teardownTransport(true);
    const transport = new PhoneTransport({
      credentials: next,
      ...(props.fetchImpl ? { fetchImpl: props.fetchImpl } : {}),
      ...(props.createRelayLink ? { createRelayLink: props.createRelayLink } : {}),
      onStateChange: (state) => {
        if (!disposed && generation === connectGeneration) setChannelState(state);
      },
      onRevoked: () => handleRevoked(next.hostId, transport),
    });
    setChannelState("connecting");
    setTransportInstance(transport);
    setRevoked(false);
    setStartupError(null);

    unsubscribeChannelReady = transport.onChannelReady(() => {
      if (generation === connectGeneration) {
        void refreshAgentRoster(transport);
      }
    });

    if (props.workspaceComponent) {
      standaloneSse = new PhoneSseStream({
        transport,
        onEvent: applyPocketEvent,
      });
      standaloneSse.start();
    }

    void transport
      .connect()
      .then(() => {
        if (generation === connectGeneration) {
          return refreshAgentRoster(transport);
        }
        return undefined;
      })
      .catch(() => undefined);

    void syncPushOptInStatus();

    if (!workspaceView()) {
      const loaded = await loadWorkspace().catch(() => undefined);
      if (loaded && !disposed) setWorkspaceView({ component: loaded });
    }
    if (!disposed && generation === connectGeneration) {
      if (typeof window !== "undefined" && window.location?.hash) {
        const initialAgent = parseAgentIdFromHash(window.location.hash);
        if (initialAgent) navigateToAgent(initialAgent, window.location.hash, true);
      }
    }
  }

  async function enterPairedWorkspace(next: PairedHostCredentials, persist = true): Promise<void> {
    const generation = ++connectGeneration;
    const storedState = persist ? saveStoredHostCredentials(next) : setActiveStoredHostId(next.hostId);
    setHosts(storedState.hosts.length > 0 ? storedState.hosts : [next]);
    setAddingHost(false);
    setRevoked(false);
    setStartupError(null);
    setTakingOverTab(false);

    teardownTransport(true);
    disposeTabLock();
    setCredentials(next);

    const lock = createWebTabLock({
      hostId: next.hostId,
      ...(props.webLocks !== undefined ? { locks: props.webLocks } : {}),
      ...(props.createBroadcastChannel ? { createBroadcastChannel: props.createBroadcastChannel } : {}),
      onLost: () => {
        if (disposed || generation !== connectGeneration) return;
        teardownTransport(true);
        setTabLocked(true);
        setChannelState("offline");
      },
    });
    activeTabLock = lock;

    const acquired = await lock.acquire();
    if (disposed || generation !== connectGeneration) {
      lock.dispose();
      return;
    }

    if (!acquired) {
      setTabLocked(true);
      setChannelState("offline");
      if (!workspaceView()) {
        void loadWorkspace()
          .then((loaded) => {
            if (!disposed && !workspaceView()) setWorkspaceView({ component: loaded });
          })
          .catch(() => undefined);
      }
      return;
    }

    setTabLocked(false);
    await startTransportForHost(next, generation);
  }

  async function handleTakeOverTab(): Promise<void> {
    const lock = activeTabLock;
    const currentCreds = credentials();
    if (!lock || !currentCreds || takingOverTab()) return;
    const generation = connectGeneration;
    setTakingOverTab(true);
    try {
      const acquired = await lock.requestTakeover();
      if (disposed || generation !== connectGeneration) return;
      if (acquired) {
        setTabLocked(false);
        await startTransportForHost(currentCreds, generation);
      }
    } finally {
      if (!disposed) setTakingOverTab(false);
    }
  }

  function handleSwitchHost(hostId: string): void {
    const current = credentials();
    if (current?.hostId === hostId) return;
    const target = hosts().find((entry) => entry.hostId === hostId);
    if (!target) return;
    void enterPairedWorkspace(target, false);
  }

  function handleAddHost(): void {
    setRevoked(false);
    setStartupError(null);
    setAddingHost(true);
  }

  function toggleLanguage(): void {
    const next = activeLocale() === "zh" ? "en" : "zh";
    languagePreference.setLanguage(next);
  }

  function toggleAppearance(): void {
    const next = appearancePreference.appearance() === "light" ? "dark" : "light";
    appearancePreference.setAppearance(next);
  }

  onSettled(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const syncViewportHeight = () => {
      if (!rootRef || !vv) return;
      rootRef.style.setProperty("--phone-pwa-viewport-height", `${Math.round(vv.height)}px`);
    };
    if (vv) {
      syncViewportHeight();
      vv.addEventListener("resize", syncViewportHeight);
    }

    const swContainer = resolveBrowserSwContainer(props.serviceWorkerContainer);
    const isSecure =
      props.serviceWorkerContainer !== undefined || typeof window === "undefined" || window.isSecureContext !== false;
    if (swContainer && isSecure) {
      swRegistrationPromise = swContainer.register("./sw.js").catch(() => null);
    }

    const handleSwMessage = (event: MessageEvent): void => {
      if (disposed || !isDynamicRecord(event.data)) return;
      if (event.data.type !== "crewbot:navigate") return;
      const hash = isString(event.data.hash) ? event.data.hash : "";
      const directAgentId = isString(event.data.agentId) ? event.data.agentId.trim() : "";
      const resolvedId = directAgentId || parseAgentIdFromHash(hash) || "";
      if (resolvedId) {
        navigateToAgent(resolvedId, hash || undefined, true);
      }
    };
    swContainer?.addEventListener?.("message", handleSwMessage);

    const handleHashChange = (): void => {
      if (disposed || typeof window === "undefined") return;
      const hashAgent = parseAgentIdFromHash(window.location.hash);
      if (hashAgent) {
        navigateToAgent(hashAgent, window.location.hash, true);
      }
    };

    const handlePageHide = (): void => {
      const currentCreds = credentials();
      const currentTransport = transportInstance();
      if (currentCreds?.persistence === "temporary" && currentTransport) {
        sendBestEffortSelfRevoke(currentTransport, false);
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("hashchange", handleHashChange);
      window.addEventListener("pagehide", handlePageHide);
    }

    const existingState = readStoredHostsState();
    setHosts(existingState.hosts);

    const fragment = extractAndStripPairingFragment(props.locationTarget);
    if (fragment.hadPairParam) {
      if (!fragment.payload) {
        setStartupError("invalid_link");
      } else {
        const payload = fragment.payload;
        setAutoPairing(true);
        setAutoPairingHostName(payload.hostName ?? null);
        if (!workspaceView()) {
          void loadWorkspace()
            .then((loaded) => {
              if (!disposed && !workspaceView()) setWorkspaceView({ component: loaded });
            })
            .catch(() => undefined);
        }
        const detectedDeviceType = detectClientDeviceType();
        void redeemPairingPayload(payload, {
          deviceName: defaultWebDeviceName(),
          deviceType: detectedDeviceType,
          persistence: detectedDeviceType === "mobile" ? "personal" : "temporary",
          clientOs: detectClientOs(),
          ...(props.fetchImpl ? { fetchImpl: props.fetchImpl } : {}),
          ...(props.createRelayLink ? { createRelayLink: props.createRelayLink } : {}),
        })
          .then(async (paired) => {
            if (disposed) return;
            setAutoPairing(false);
            await enterPairedWorkspace(paired, true);
          })
          .catch((error) => {
            if (disposed) return;
            setAutoPairing(false);
            setStartupError(error instanceof PhonePairError ? error.kind : "failed");
          });
      }
    } else if (existingState.activeHost) {
      void enterPairedWorkspace(existingState.activeHost, false);
    }

    return () => {
      disposed = true;
      connectGeneration += 1;
      if (vv) vv.removeEventListener("resize", syncViewportHeight);
      swContainer?.removeEventListener?.("message", handleSwMessage);
      if (typeof window !== "undefined") {
        window.removeEventListener("hashchange", handleHashChange);
        window.removeEventListener("pagehide", handlePageHide);
      }
      disposeTabLock();
      teardownTransport(true);
      webDesktopNotifier.dispose();
    };
  });

  const activeHostShell = () => {
    if (addingHost()) return null;
    const creds = credentials();
    if (!creds) return null;
    return creds;
  };

  const activeWorkspaceSession = () => {
    if (tabLocked()) return null;
    const creds = credentials();
    const transport = transportInstance();
    const view = workspaceView()?.component;
    if (!creds || !transport || !view) return null;
    return { credentials: creds, transport, view };
  };

  return (
    <StaticI18nProvider
      locale={activeLocale()}
      formatLocale={formatLocale(
        languagePreference.language(),
        typeof navigator === "undefined" ? "en" : navigator.language,
      )}
    >
      <NotificationObserver onShown={reportNotification}>
        <div ref={rootRef} class="phone-pwa-root">
          <Toaster onToastShown={reportNotification} />
          <Show
            when={activeHostShell()}
            keyed
            fallback={
              <PhonePairPage
                autoPairing={autoPairing()}
                autoPairingHostName={autoPairingHostName()}
                revoked={revoked()}
                initialError={startupError()}
                canCancel={hosts().length > 0}
                onCancel={() => {
                  setAddingHost(false);
                  const firstHost = hosts()[0];
                  if (!credentials() && firstHost) {
                    void enterPairedWorkspace(firstHost, false);
                  }
                }}
                onPaired={(paired) => void enterPairedWorkspace(paired, true)}
                onToggleLanguage={toggleLanguage}
                {...(props.fetchImpl ? { fetchImpl: props.fetchImpl } : {})}
                {...(props.createRelayLink ? { createRelayLink: props.createRelayLink } : {})}
                {...(props.currentOrigin ? { currentOrigin: props.currentOrigin } : {})}
              />
            }
          >
            {(activeHost) => (
              <div class="phone-pwa-shell">
                <PhoneStatusBar
                  hostName={activeHost.hostName}
                  activeHostId={activeHost.hostId}
                  hosts={hosts().map((item) => ({
                    hostId: item.hostId,
                    hostName: item.hostName,
                    ...(item.persistence ? { persistence: item.persistence } : {}),
                  }))}
                  isTemporary={activeHost.persistence === "temporary"}
                  channelState={channelState()}
                  appearance={appearancePreference.appearance()}
                  onSwitchHost={handleSwitchHost}
                  onAddHost={handleAddHost}
                  onReconnect={() =>
                    void transportInstance()
                      ?.reconnectNow({ force: true })
                      .catch(() => undefined)
                  }
                  onToggleLanguage={toggleLanguage}
                  onToggleAppearance={toggleAppearance}
                  onUnpair={handleUnpair}
                />

                <Show
                  when={!tabLocked()}
                  fallback={
                    <TabLockOverlay
                      hostName={activeHost.hostName}
                      takingOver={takingOverTab()}
                      onTakeOver={() => void handleTakeOverTab()}
                    />
                  }
                >
                  <Show when={activeWorkspaceSession()} keyed>
                    {(session) => (
                      <>
                        <PhoneAttentionBanner
                          approvals={pendingApprovals()}
                          questions={pendingQuestions()}
                          browserTakeovers={browserTakeovers()}
                          workingAgents={workingAgents()}
                          busyApprovalIds={busyApprovalIds()}
                          onAllowApproval={(item) => void handleApprovalDecision(session.transport, item, "accept")}
                          onDenyApproval={(item) => void handleApprovalDecision(session.transport, item, "decline")}
                          onAnswerQuestion={(item) => navigateToAgent(item.agentId)}
                          onOpenBrowserTakeover={(item) => setLiveBrowserTabId(item.tabId)}
                          onSelectAgent={(agentId) => navigateToAgent(agentId)}
                          showPushPrompt={showPushPrompt()}
                          pushState={pushState()}
                          onEnablePush={() => void handleEnablePush(session.transport)}
                        />

                        <div class="phone-pwa-workspace">
                          <Dynamic
                            component={session.view}
                            accountId={session.credentials.ownerAccountId}
                            accountEmail=""
                            accountName={session.credentials.hostName}
                            accountAvatarUrl={null}
                            accountChatColor={null}
                            accountFetch={standaloneAccountFetch}
                            onSessionCheck={async () => {
                              await session.transport.reconnectNow().catch(() => undefined);
                            }}
                            onLogout={async () => {
                              handleUnpair();
                            }}
                            onOpenLiveBrowser={(tabId: string) => setLiveBrowserTabId(tabId)}
                            createRuntime={createPhoneWebWorkspaceRuntime({
                              transport: session.transport,
                              credentials: session.credentials,
                              onPhoneEvent: applyPocketEvent,
                              onOpenLiveBrowser: (tabId: string) => setLiveBrowserTabId(tabId),
                            })}
                            language={languagePreference.language()}
                            onChangeLanguage={languagePreference.setLanguage}
                            appearance={appearancePreference.appearance()}
                            onChangeAppearance={appearancePreference.setAppearance}
                          />
                        </div>

                        <div class="phone-pwa-voice-dock">
                          <PhoneVoiceHoldButton
                            disabled={channelState() !== "relay" && channelState() !== "lan"}
                            openDuplexStream={(path) => session.transport.openDuplexStream(path)}
                            onTranscript={(text) => void handleVoiceTranscript(session.transport, text)}
                            {...(props.getUserMedia ? { getUserMedia: props.getUserMedia } : {})}
                            {...(props.startVoiceCapture ? { startCapture: props.startVoiceCapture } : {})}
                          />
                        </div>

                        <PhoneBrowserLiveModal
                          open={liveBrowserTabId() !== null}
                          tabId={liveBrowserTabId()}
                          openDuplexStream={(path, opts) => session.transport.openDuplexStream(path, opts)}
                          onClose={() => setLiveBrowserTabId(null)}
                          onNavigateBack={(tabId) =>
                            void session.transport
                              .fetch(TEAM_API_ROUTES.browser.navigate, {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...teamProtocolHeaders() },
                                body: JSON.stringify({ tabId, direction: "back" }),
                              })
                              .catch(() => undefined)
                          }
                          onNavigateForward={(tabId) =>
                            void session.transport
                              .fetch(TEAM_API_ROUTES.browser.navigate, {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...teamProtocolHeaders() },
                                body: JSON.stringify({ tabId, direction: "forward" }),
                              })
                              .catch(() => undefined)
                          }
                          onReload={(tabId) =>
                            void session.transport
                              .fetch(TEAM_API_ROUTES.browser.reload, {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...teamProtocolHeaders() },
                                body: JSON.stringify({ tabId }),
                              })
                              .catch(() => undefined)
                          }
                        />
                      </>
                    )}
                  </Show>
                </Show>
              </div>
            )}
          </Show>
        </div>
      </NotificationObserver>
    </StaticI18nProvider>
  );
}
