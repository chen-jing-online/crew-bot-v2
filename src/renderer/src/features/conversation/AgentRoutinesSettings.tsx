import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import {
  ROUTINE_LIMIT_POLICIES,
  ROUTINE_MISSED_POLICIES,
  type RoutineLimitPolicy,
  type RoutineMissedPolicy,
  type RoutineResultConnectionOption,
  type RoutineResultDelivery,
  type RoutineResultDestination,
  type RoutineRunFields,
  type RoutineRunStatus,
  type RoutineSchedule,
} from "@crewbot/contracts/ipc";
import type { AppMessages, AppTextKey } from "@crewbot/i18n";
import { nextRoutineOccurrence } from "@crewbot/team-client/routine-schedule";
import {
  Button,
  Calendar,
  ChevronDown,
  ChevronLeft,
  CircleCheck,
  Clock3,
  ConfirmDialog,
  Dialog,
  IconButton,
  Input,
  Link,
  Plus,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  SwitchField,
  Text,
  Textarea,
  toast,
  X,
  Zap,
} from "@crewbot/ui";
import { createScrollFades } from "@crewbot/ui/components/createScrollFades";
import type { AgentProfile } from "@crewbot/ui/data";
import { AgentAvatar } from "@crewbot/ui/features/agents/AgentAvatar";
import {
  type RoutineResultChoice,
  RoutineResultDestinationField,
} from "@crewbot/ui/features/conversation/RoutineResultDestinationField";
import { RoutineRunHistory } from "@crewbot/ui/features/conversation/RoutineRunHistory";
import {
  RoutineDateField,
  RoutineSchedulePicker,
  RoutineTimeField,
} from "@crewbot/ui/features/conversation/RoutineSchedulePicker";
import {
  ROUTINE_EVERY_DAY,
  type RoutineScheduleDraft,
  routineWeekdayInitial,
  routineWeekdayName,
  switchDraftKind,
  toggleRoutineDay,
} from "@crewbot/ui/features/conversation/routine-schedule-draft";
import {
  ROUTINE_LOCAL_DRAFT_KINDS,
  ROUTINE_SAVED_DRAFT_KINDS,
  routineDraftProblem,
  routineOnceCompleted,
  routineOncePassed,
  routineScheduleFromDraft,
  routineScheduleToDraft,
} from "@crewbot/ui/features/conversation/routine-schedule-saved";
import { type TextValue, useText } from "@crewbot/ui/text";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { type DesktopAnalyticsScope, desktopAnalytics } from "../../analytics";
import { writeClipboardText } from "../../clipboard";
import { webhookFailureCode } from "../../webhook-failure-code";
import { isEventRoutine, routineListSummary, routineScheduleOf } from "./routine-summary";
import type { RoutineEditorRecord, RoutinesPort } from "./routines-port";

export interface RoutineSelectionRequest {
  /** Null starts a new routine. */
  routineId: string | null;
  routineName: string;
  nonce: number;
}

export type RoutineEntryMode = "direct" | "from-settings";

type UiFrequency = "daily" | "weekly" | "once" | "advanced";

type PendingRoutineExit =
  | "list"
  | "close"
  | "new"
  | { kind: "routine-selection"; routine: RoutineEditorRecord | null; routineName: string }
  | { kind: "conversation-message"; messageId: string; routineId: string | null };

interface RoutineDraft {
  id: string | null;
  name: string;
  instruction: string;
  active: boolean;
  /** Saved as it is until the user changes a schedule control, so a rename keeps an advanced schedule intact. */
  schedule: RoutineSchedule;
  scheduleDraft: RoutineScheduleDraft;
  uiFrequency: UiFrequency;
  limitPolicy: RoutineLimitPolicy;
  missedPolicy: RoutineMissedPolicy;
  /** Undefined until the user picks a place: the saved one applies. Null stops sending. */
  destination: RoutineResultChoice | null | undefined;
}

export type RoutineModalOwnerAgent = Pick<
  AgentProfile,
  "name" | "avatarSeed" | "avatarHue" | "avatarColor" | "avatarUrl"
>;

export const RETAINED_ROUTINE_SETTINGS_KEYS: readonly (keyof AppMessages)[] = [
  "routine.settings.backToSettings",
  "routine.settings.routine",
  "routine.settings.closeDetails",
  "routine.settings.empty",
  "routine.settings.completed",
  "routine.settings.whenToRun",
  "routine.settings.triggerWebhook",
  "routine.trigger.kind",
  "routine.settings.instruction",
];

const LIMIT_POLICY_LABELS = {
  wait: "routine.settings.limitPolicy.wait",
  skip: "routine.settings.limitPolicy.skip",
} as const satisfies Record<RoutineLimitPolicy, AppTextKey>;

const MISSED_POLICY_LABELS = {
  skip: "routine.settings.missedPolicy.skip",
  "run-once": "routine.settings.missedPolicy.runOnce",
} as const satisfies Record<RoutineMissedPolicy, AppTextKey>;

const WEEKDAYS_MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0] as const;

const NEW_ROUTINE_SCHEDULE: RoutineScheduleDraft = { kind: "daily", days: ROUTINE_EVERY_DAY, time: "09:00" };

export interface AgentRoutinesSettingsProps {
  /** Names the owner and owns every call. A channel passes `channelRoutinesPort` here. */
  port: RoutinesPort;
  onCountChange: (count: number) => void;
  /** Controls the modal visibility. Defaults to `true` when mounted conditionally. */
  open?: boolean | undefined;
  /**
   * `direct`: opened directly for creating or editing one routine (no list step, no `<` back button).
   * `from-settings`: opened from Agent/Channel Settings or Agent Detail (starts on list, shows `←` in editor).
   */
  entryMode?: RoutineEntryMode | undefined;
  /** Agent identity shown in the modal header and empty-state prompt. */
  agent?: RoutineModalOwnerAgent | undefined;
  /** Fallback owner name (e.g. channel name) when `agent` is absent. */
  ownerName?: string | undefined;
  onBack?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
  selectionRequest?: RoutineSelectionRequest | null | undefined;
  onSelectionRequestHandled?: ((nonce: number) => void) | undefined;
  /** Opens the message of a routine run in the chat. */
  onOpenRun?: ((messageId: string, routineId?: string) => void) | undefined;
}

function codeUnitOrder(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function AgentRoutinesSettings(props: AgentRoutinesSettingsProps) {
  const text = useText();
  const { t, errorMessage } = text;
  const isOpen = () => props.open !== false;
  const isDirect = () => props.entryMode === "direct";
  const ownerLabel = () => props.agent?.name ?? props.ownerName;
  const currentPort = createMemo(() => props.port);

  const [routines, setRoutines] = createSignal<RoutineEditorRecord[]>([]);
  const [latestRunStatus, setLatestRunStatus] = createSignal<ReadonlyMap<string, RoutineRunStatus>>(new Map());
  // The host lists the last changed routine first. Newest-created first keeps a row in place
  // when it is paused or edited. Ties use code-unit order, as SQLite does.
  const listedRoutines = createMemo(() =>
    [...routines()].sort((a, b) => codeUnitOrder(b.createdAt, a.createdAt) || codeUnitOrder(a.id, b.id)),
  );
  const [draft, setDraft] = createSignal<RoutineDraft | null>(null);
  const [runs, setRuns] = createSignal<RoutineRunFields[]>([]);
  // Where the open routine sends its answers. Only an agent routine on this computer has a place.
  const [resultOptions, setResultOptions] = createSignal<RoutineResultConnectionOption[]>([]);
  const [savedDestination, setSavedDestination] = createSignal<RoutineResultDestination | null>(null);
  const [deliveries, setDeliveries] = createSignal<RoutineResultDelivery[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [routinesLoaded, setRoutinesLoaded] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [dirty, setDirty] = createSignal(false);
  const [testing, setTesting] = createSignal(false);
  const [moreOpen, setMoreOpen] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  // Set by a Save of a draft with a missing field, so the fields say what is missing.
  const [showErrors, setShowErrors] = createSignal(false);
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);
  // The list rows whose active switch waits for the host.
  const [togglingIds, setTogglingIds] = createSignal<ReadonlySet<string>>(new Set());
  const [pendingExit, setPendingExit] = createSignal<PendingRoutineExit | null>(null);
  const scrollFades = createScrollFades();
  let modalContent: HTMLElement | undefined;
  let draftRevision = 0;
  // The saved routine the open draft started from. A field that still matches it is unedited.
  let draftBase: RoutineEditorRecord | null = null;

  onCleanup(scrollFades.stop);

  // Only the newest list applies: an older response can arrive after a save and undo it.
  let listRequest = 0;

  function closeModal(): void {
    (props.onClose ?? props.onBack)?.();
  }

  async function loadLatestRunStatuses(
    items: readonly RoutineEditorRecord[],
    request: number,
    port: RoutinesPort = currentPort(),
  ): Promise<void> {
    const scheduled = items.filter((item) => !isWebhookRecord(item));
    if (scheduled.length === 0) {
      if (request === listRequest) setLatestRunStatus(new Map());
      return;
    }
    const entries = await Promise.all(
      scheduled.map(async (item) => {
        try {
          const recent = await port.listRuns(item.id, 1);
          const latest = recent.find((run) => !run.missed);
          return latest ? ([item.id, latest.status] as const) : null;
        } catch {
          return null;
        }
      }),
    );
    if (request !== listRequest) return;
    const map = new Map<string, RoutineRunStatus>();
    for (const entry of entries) {
      if (entry) map.set(entry[0], entry[1]);
    }
    setLatestRunStatus(map);
  }

  async function loadRoutines(port: RoutinesPort = currentPort()): Promise<void> {
    const request = ++listRequest;
    try {
      const next = await port.list();
      if (request !== listRequest) return;
      setRoutines(next);
      setRoutinesLoaded(true);
      props.onCountChange(next.length);
      void loadLatestRunStatuses(next, request, port);
      const selectedId = draft()?.id;
      const selected = selectedId ? next.find((routine) => routine.id === selectedId) : undefined;
      if (selectedId && !selected) {
        if (isDirect()) closeModal();
        else closeEditor();
      }
      if (selected) refreshDraft(selected);
    } catch (caught) {
      if (request !== listRequest) return;
      setRoutinesLoaded(false);
      setError(errorMessage(caught, t("routine.settings.loadFailed")));
    } finally {
      if (request === listRequest) setLoading(false);
    }
  }

  async function loadRuns(routineId: string, port: RoutinesPort = currentPort()): Promise<void> {
    try {
      const next = await port.listRuns(routineId, 10);
      setRuns(next);
      const latest = next.find((run) => !run.missed);
      setLatestRunStatus((previous) => {
        const map = new Map(previous);
        if (latest) map.set(routineId, latest.status);
        else map.delete(routineId);
        return map;
      });
    } catch (caught) {
      setError(errorMessage(caught, t("routine.settings.loadRunsFailed")));
    }
  }

  /** The open routine's place and deliveries. A late answer for a routine that is no longer open is dropped. */
  async function loadResults(routineId: string, port: RoutinesPort = currentPort()): Promise<void> {
    const results = port.results;
    if (!results) return;
    try {
      const [destination, items] = await Promise.all([
        results.destination(routineId),
        results.deliveries?.(routineId) ?? Promise.resolve([]),
      ]);
      if (draft()?.id !== routineId) return;
      setSavedDestination(destination);
      setDeliveries(items);
    } catch (caught) {
      if (draft()?.id === routineId) setError(errorMessage(caught, t("routine.settings.resultDestination.loadFailed")));
    }
  }

  async function loadResultOptions(port: RoutinesPort = currentPort()): Promise<void> {
    const results = port.results;
    if (!results) return;
    try {
      setResultOptions(await results.options());
    } catch (caught) {
      setError(errorMessage(caught, t("routine.settings.resultDestination.loadFailed")));
    }
  }

  function resetResults(): void {
    setSavedDestination(null);
    setDeliveries([]);
  }

  createEffect(
    () => [isOpen(), currentPort()] as const,
    ([open, port]) => {
      if (!open) return;
      return port.subscribe(() => {
        void loadRoutines(port);
        const routineId = draft()?.id;
        if (routineId) {
          void loadRuns(routineId, port);
          void loadResults(routineId, port);
        }
      });
    },
  );

  // The port is new after each activity of the agent, and an effect runs again for an equal value.
  // The memo closes the open routine only when the owner or modal open state changes.
  const ownerId = createMemo(() => currentPort().ownerId);
  createEffect(
    () => ({
      open: isOpen(),
      ownerId: ownerId(),
      creatingNew: untrack(() => props.selectionRequest?.routineId === null),
      port: untrack(currentPort),
    }),
    ({ open, creatingNew, port }) => {
      if (!open) {
        listRequest += 1;
        closeEditor();
        return;
      }
      if (!creatingNew) {
        closeEditor();
      }
      setLoading(true);
      setRoutinesLoaded(false);
      void untrack(() => loadRoutines(port));
    },
  );

  let lastSelectionRequestNonce: number | undefined;
  createEffect(
    () => ({
      open: isOpen(),
      request: props.selectionRequest,
      loading: loading(),
      loaded: routinesLoaded(),
      routines: routines(),
      port: untrack(currentPort),
      onSelectionRequestHandled: untrack(() => props.onSelectionRequestHandled),
    }),
    ({ open, request, loading: isLoading, loaded, routines: currentRoutines, port, onSelectionRequestHandled }) => {
      if (!open || !request || request.nonce === lastSelectionRequestNonce) return;
      // Creating a new routine needs no list read first, so direct creation renders immediately without flashing the list.
      if (request.routineId === null) {
        lastSelectionRequestNonce = request.nonce;
        onSelectionRequestHandled?.(request.nonce);
        untrack(() => requestExit("new", port));
        return;
      }
      if (isLoading) return;
      lastSelectionRequestNonce = request.nonce;
      onSelectionRequestHandled?.(request.nonce);
      if (!loaded) return;
      untrack(() => {
        const found = currentRoutines.find((routine) => routine.id === request.routineId) ?? null;
        requestRoutineSelection(request, found && !isWebhookRecord(found) ? found : null, port);
      });
    },
  );

  createEffect(
    () => [draft(), routines().length, runs().length, loading(), confirmDelete(), moreOpen(), error()] as const,
    () => {
      scrollFades.remeasure();
    },
  );

  /**
   * Takes a change saved elsewhere, such as from a chat card, into each field the person did not
   * edit here. Without it, the next Save would write the old values back.
   */
  function refreshDraft(routine: RoutineEditorRecord): void {
    if (isWebhookRecord(routine)) return;
    const base = draftBase;
    draftBase = routine;
    if (base?.id !== routine.id) return;
    setDraft((current) => {
      if (current?.id !== routine.id) return current;
      const scheduleEdited = JSON.stringify(current.schedule) !== JSON.stringify(routineScheduleOf(base));
      return {
        ...current,
        name: current.name === base.name ? routine.name : current.name,
        instruction: current.instruction === base.instruction ? routine.instruction : current.instruction,
        active: current.active === base.active ? routine.active : current.active,
        limitPolicy:
          current.limitPolicy === (base.limitPolicy ?? "wait") ? (routine.limitPolicy ?? "wait") : current.limitPolicy,
        missedPolicy:
          current.missedPolicy === (base.missedPolicy ?? "skip")
            ? (routine.missedPolicy ?? "skip")
            : current.missedPolicy,
        ...(scheduleEdited ? {} : scheduleFieldsOf(routine)),
      };
    });
  }

  function openRoutine(routine: RoutineEditorRecord, port: RoutinesPort = currentPort()): void {
    if (isWebhookRecord(routine)) return;
    draftBase = routine;
    setConfirmDelete(false);
    setMoreOpen(false);
    setError(null);
    draftRevision = 0;
    setDirty(false);
    setDraft({
      id: routine.id,
      name: routine.name,
      instruction: routine.instruction,
      active: routine.active,
      limitPolicy: routine.limitPolicy ?? "wait",
      missedPolicy: routine.missedPolicy ?? "skip",
      ...scheduleFieldsOf(routine),
      destination: undefined,
    });
    setShowErrors(false);
    resetResults();
    void loadRuns(routine.id, port);
    void loadResults(routine.id, port);
    void loadResultOptions(port);
  }

  function createDraft(port: RoutinesPort = currentPort()): void {
    draftBase = null;
    setConfirmDelete(false);
    setMoreOpen(false);
    setRuns([]);
    setError(null);
    draftRevision = 0;
    setDirty(false);
    setDraft({
      id: null,
      name: "",
      instruction: "",
      active: true,
      schedule: routineScheduleFromDraft(NEW_ROUTINE_SCHEDULE),
      scheduleDraft: NEW_ROUTINE_SCHEDULE,
      uiFrequency: "daily",
      limitPolicy: "wait",
      missedPolicy: "skip",
      destination: undefined,
    });
    setShowErrors(false);
    resetResults();
    void loadResultOptions(port);
  }

  function closeEditor(): void {
    draftBase = null;
    setDraft(null);
    setRuns([]);
    setMoreOpen(false);
    setError(null);
    draftRevision = 0;
    setDirty(false);
    setConfirmDelete(false);
    setPendingExit(null);
    setShowErrors(false);
    resetResults();
  }

  function requestRoutineSelection(
    request: RoutineSelectionRequest,
    routine: RoutineEditorRecord | null,
    port?: RoutinesPort,
  ): void {
    const current = draft();
    if (routine && current?.id === routine.id) {
      if (!dirty()) openRoutine(routine, port);
      return;
    }
    const target: PendingRoutineExit = {
      kind: "routine-selection",
      routine,
      routineName: request.routineName,
    };
    if (current && dirty() && !isBlankNewDraft(current)) {
      setPendingExit(target);
      return;
    }
    performExit(target, port);
  }

  function requestExit(target: PendingRoutineExit, port?: RoutinesPort): void {
    if (saving()) return;
    const current = draft();
    if (current && dirty() && !isBlankNewDraft(current)) {
      setPendingExit(target);
      return;
    }
    performExit(target, port);
  }

  function requestOpenRun(messageId: string): void {
    requestExit({ kind: "conversation-message", messageId, routineId: draft()?.id ?? null });
  }

  function performExit(target: PendingRoutineExit, port?: RoutinesPort): void {
    setPendingExit(null);
    if (target === "list") {
      closeEditor();
      return;
    }
    if (target === "close") {
      closeEditor();
      closeModal();
      return;
    }
    if (target === "new") {
      createDraft(port);
      return;
    }
    if (target.kind === "conversation-message") {
      props.onOpenRun?.(target.messageId, target.routineId ?? undefined);
      return;
    }
    closeEditor();
    if (target.routine) {
      openRoutine(target.routine, port);
      return;
    }
    setError(t("routine.settings.missing", { name: target.routineName }));
  }

  function discardChanges(): void {
    const target = pendingExit();
    if (target) performExit(target);
  }

  /** A done one-time routine that gets a later time is active again, so it runs at that time. */
  function reopened(value: RoutineDraft): RoutineDraft {
    const base = draftBase;
    if (value.active || value.schedule.kind !== "once" || !base || !routineCompleted(base)) return value;
    return routineOncePassed(value.schedule, base.timezone) ? value : { ...value, active: true };
  }

  function changeDraft(change: (current: RoutineDraft) => RoutineDraft): void {
    setDraft((current) => (current ? change(current) : current));
    draftRevision += 1;
    setDirty(true);
  }

  async function saveDraft(): Promise<void> {
    const current = draft();
    if (!current || saving()) return;
    if (!validDraft(current)) {
      setShowErrors(true);
      return;
    }
    if (!dirty() && current.id !== null) return;
    const savingRevision = draftRevision;
    setSaving(true);
    setError(null);
    const startedAt = performance.now();
    const action = current.id ? "update" : "create";
    const analytics = desktopAnalytics.scope();
    try {
      const result = await props.port.save({
        routineId: current.id,
        name: current.name.trim(),
        instruction: current.instruction.trim(),
        active: current.active,
        // An update keeps the saved zone, so an edit on a computer in another zone does not move the schedule.
        timezone:
          (current.id ? draftBase?.timezone : undefined) ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
        schedule: current.schedule,
        trigger: { kind: "schedule", schedule: current.schedule },
        limitPolicy: current.limitPolicy,
        missedPolicy: current.missedPolicy,
      });
      const saved = result.routine;
      setRoutines((items) => {
        const next = items.some((routine) => routine.id === saved.id)
          ? items.map((routine) => (routine.id === saved.id ? saved : routine))
          : [saved, ...items];
        props.onCountChange(next.length);
        return next;
      });
      setDraft((latest) => (latest && latest.id === current.id ? { ...latest, id: saved.id } : latest));
      if (draft()?.id === current.id) draftBase = saved;
      const destinationSaved = await saveDestination(saved.id, current.destination);
      if (draftRevision === savingRevision && destinationSaved) setDirty(false);
      if (!current.id) void loadRuns(saved.id);
      trackRoutineAction(analytics, action, current.schedule, startedAt, "succeeded");
    } catch (caught) {
      trackRoutineAction(analytics, action, current.schedule, startedAt, "failed", caught);
      setError(errorMessage(caught, t("routine.settings.saveFailed")));
    } finally {
      setSaving(false);
    }
  }

  /**
   * Saves the place after the routine, which a new routine needs first. The routine stays saved when
   * this fails, and the editor keeps its changes so that Save tries again.
   */
  async function saveDestination(
    routineId: string,
    destination: RoutineResultChoice | null | undefined,
  ): Promise<boolean> {
    const results = props.port.results;
    if (!results || destination === undefined) return true;
    try {
      const saved = await results.setDestination(routineId, destination);
      if (draft()?.id !== routineId) return true;
      setSavedDestination(saved);
      setDraft((latest) => {
        if (!latest || latest.id !== routineId || latest.destination !== destination) return latest;
        return { ...latest, destination: undefined };
      });
      return true;
    } catch (caught) {
      setError(errorMessage(caught, t("routine.settings.resultDestination.saveFailed")));
      return false;
    }
  }

  /** A joined server keeps the deliveries on its host, so its history has none. */
  function deliveryHistory() {
    return props.port.results?.deliveries ? { items: deliveries(), onResend: resendDelivery } : undefined;
  }

  async function resendDelivery(runId: string): Promise<void> {
    const resend = props.port.results?.resend;
    const routineId = draft()?.id;
    if (!resend || !routineId) return;
    await resend(runId);
    await loadResults(routineId);
  }

  async function deleteRoutine(): Promise<void> {
    if (deleting()) return;
    const current = draft();
    if (!current?.id) {
      if (isDirect()) closeModal();
      else closeEditor();
      return;
    }
    const startedAt = performance.now();
    const analytics = desktopAnalytics.scope();
    setDeleting(true);
    setError(null);
    try {
      await props.port.remove(current.id);
      setRoutines((items) => {
        const next = items.filter((routine) => routine.id !== current.id);
        props.onCountChange(next.length);
        return next;
      });
      closeEditor();
      if (isDirect()) closeModal();
      trackRoutineAction(analytics, "delete", current.schedule, startedAt, "succeeded");
    } catch (caught) {
      trackRoutineAction(analytics, "delete", current.schedule, startedAt, "failed", caught);
      setError(errorMessage(caught, t("routine.settings.deleteFailed")));
    } finally {
      setDeleting(false);
    }
  }

  /**
   * Pauses or resumes a routine from the list. It saves the routine as the editor does, with only
   * `active` changed, so the host keeps every other field.
   */
  async function setRoutineActive(routine: RoutineEditorRecord, active: boolean): Promise<void> {
    if (isWebhookRecord(routine) || togglingIds().has(routine.id)) return;
    setTogglingIds((current) => new Set(current).add(routine.id));
    const schedule = routineScheduleOf(routine);
    const startedAt = performance.now();
    const analytics = desktopAnalytics.scope();
    try {
      const { routine: saved } = await props.port.save({
        routineId: routine.id,
        name: routine.name,
        instruction: routine.instruction,
        active,
        timezone: routine.timezone,
        schedule,
        trigger: { kind: "schedule", schedule },
        ...(routine.limitPolicy ? { limitPolicy: routine.limitPolicy } : {}),
        ...(routine.missedPolicy ? { missedPolicy: routine.missedPolicy } : {}),
      });
      setRoutines((items) => items.map((item) => (item.id === saved.id ? saved : item)));
      trackRoutineAction(analytics, "update", schedule, startedAt, "succeeded");
    } catch (caught) {
      trackRoutineAction(analytics, "update", schedule, startedAt, "failed", caught);
      const fallback = active ? t("routine.settings.resumeFailed") : t("routine.settings.pauseFailed");
      actionToast.error(errorMessage(caught, fallback));
    } finally {
      setTogglingIds((current) => {
        const next = new Set(current);
        next.delete(routine.id);
        return next;
      });
    }
  }

  async function testRun(): Promise<void> {
    const current = draft();
    if (!current?.id || testing()) return;
    setTesting(true);
    setError(null);
    const startedAt = performance.now();
    const analytics = desktopAnalytics.scope();
    try {
      await props.port.test(current.id);
      trackRoutineAction(analytics, "test", current.schedule, startedAt, "succeeded");
      await loadRuns(current.id);
    } catch (caught) {
      trackRoutineAction(analytics, "test", current.schedule, startedAt, "failed", caught);
      setError(errorMessage(caught, t("routine.settings.testFailed")));
    } finally {
      setTesting(false);
    }
  }

  function scheduleKinds() {
    return props.port.onceSchedule ? ROUTINE_LOCAL_DRAFT_KINDS : ROUTINE_SAVED_DRAFT_KINDS;
  }

  async function copyRunCommand(): Promise<void> {
    const routineId = draft()?.id;
    const runCommand = props.port.runCommand;
    if (!routineId || !runCommand) return;
    setError(null);
    try {
      await writeClipboardText(await runCommand(routineId));
      toast.success(t("routine.settings.runCommandCopied"));
    } catch (caught) {
      setError(errorMessage(caught, t("routine.settings.copyRunCommandFailed")));
    }
  }

  function selectFrequency(mode: "daily" | "weekly" | "once"): void {
    changeDraft((current) => {
      if (current.uiFrequency === mode) return current;
      const now = new Date();
      const time = currentDraftTime(current.scheduleDraft);
      if (mode === "daily") {
        const nextDraft: RoutineScheduleDraft = { kind: "daily", days: ROUTINE_EVERY_DAY, time };
        return reopened({
          ...current,
          uiFrequency: "daily",
          scheduleDraft: nextDraft,
          schedule: { kind: "daily", time },
        });
      }
      if (mode === "weekly") {
        const days = weeklyDaysForSwitch(current.scheduleDraft);
        const schedule = scheduleFromWeeklyDays(days, time);
        const nextDraft: RoutineScheduleDraft =
          days.length === 1 ? { kind: "weekly", weekday: days[0] ?? 1, time } : { kind: "daily", days, time };
        return reopened({
          ...current,
          uiFrequency: "weekly",
          scheduleDraft: nextDraft,
          schedule,
        });
      }
      const onceDraft = switchDraftKind(current.scheduleDraft, "once", now);
      return reopened({
        ...withSchedule(current, onceDraft),
        uiFrequency: "once",
      });
    });
  }

  function toggleWeekday(day: number): void {
    changeDraft((current) => {
      const time = currentDraftTime(current.scheduleDraft);
      const currentDays = currentWeeklyDays(current.scheduleDraft);
      const nextDays = toggleRoutineDay(currentDays, day);
      const schedule = scheduleFromWeeklyDays(nextDays, time);
      const nextDraft: RoutineScheduleDraft =
        nextDays.length === 1
          ? { kind: "weekly", weekday: nextDays[0] ?? 1, time }
          : { kind: "daily", days: nextDays, time };
      return reopened({
        ...current,
        uiFrequency: "weekly",
        scheduleDraft: nextDraft,
        schedule,
      });
    });
  }

  function changeTime(time: string): void {
    changeDraft((current) => {
      if (current.uiFrequency === "daily") {
        const nextDraft: RoutineScheduleDraft = { kind: "daily", days: ROUTINE_EVERY_DAY, time };
        return reopened({ ...current, scheduleDraft: nextDraft, schedule: { kind: "daily", time } });
      }
      if (current.uiFrequency === "weekly") {
        const days = currentWeeklyDays(current.scheduleDraft);
        const schedule = scheduleFromWeeklyDays(days, time);
        const nextDraft: RoutineScheduleDraft =
          days.length === 1 ? { kind: "weekly", weekday: days[0] ?? 1, time } : { kind: "daily", days, time };
        return reopened({ ...current, scheduleDraft: nextDraft, schedule });
      }
      if (current.scheduleDraft.kind === "once") {
        const nextDraft: RoutineScheduleDraft = { ...current.scheduleDraft, time };
        return reopened({ ...withSchedule(current, nextDraft), uiFrequency: "once" });
      }
      return current;
    });
  }

  function changeOnceDate(date: string): void {
    changeDraft((current) => {
      if (current.scheduleDraft.kind !== "once") return current;
      const nextDraft: RoutineScheduleDraft = { ...current.scheduleDraft, date };
      return reopened({ ...withSchedule(current, nextDraft), uiFrequency: "once" });
    });
  }

  const activeTimezone = () =>
    (draft()?.id ? draftBase?.timezone : undefined) ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");

  const hasMoreSettings = (current: RoutineDraft) =>
    Boolean(
      (props.port.limitPolicy && current.uiFrequency !== "once") ||
        props.port.missedPolicy ||
        (props.port.results && (resultOptions().length > 0 || savedDestination())) ||
        (props.port.runCommand && current.id) ||
        props.port.ownerNoun !== "channel",
    );

  const headerTitle = () => {
    const current = draft();
    if (current) {
      return current.id === null ? t("routine.settings.createTitle") : t("routine.settings.editTitle");
    }
    if (isDirect()) {
      return props.selectionRequest?.routineId === null
        ? t("routine.settings.createTitle")
        : t("routine.settings.editTitle");
    }
    return t("routine.settings.routines");
  };

  const headerOwnerMeta = () => {
    const name = ownerLabel();
    if (!name) return null;
    if (!draft() && !isDirect() && !loading() && routines().length > 0) {
      return t("routine.settings.ownerWithCount", { name, count: routines().length });
    }
    return name;
  };

  const guardUnsavedClose = () => {
    const current = draft();
    return Boolean(saving() || pendingExit() !== null || (current && dirty() && !isBlankNewDraft(current)));
  };

  const inlineError = () => (draft() !== null || !isDirect() || loading() ? error() : null);

  return (
    <>
      <Dialog.Root
        open={isOpen()}
        onOpenChange={(next) => {
          if (!next && pendingExit() === null) {
            requestExit("close");
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="agent-routines-modal-overlay" />
          <Dialog.Content
            as="section"
            ref={(element) => {
              modalContent = element;
            }}
            class="agent-routines-modal"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              modalContent?.focus({ preventScroll: true });
            }}
            onEscapeKeyDown={(event) => {
              if (guardUnsavedClose()) {
                event.preventDefault();
                if (!saving() && pendingExit() === null) requestExit("close");
              }
            }}
            onInteractOutside={(event) => {
              if (guardUnsavedClose()) {
                event.preventDefault();
                if (!saving() && pendingExit() === null) requestExit("close");
              }
            }}
          >
            <header class="agent-routines-header">
              <Show when={!isDirect() && draft() !== null}>
                <IconButton
                  variant="ghost"
                  type="button"
                  size="icon-xs"
                  class="agent-routines-icon-btn"
                  label={t("routine.settings.backToRoutines")}
                  disabled={saving()}
                  onClick={() => requestExit("list")}
                >
                  <ChevronLeft aria-hidden="true" />
                </IconButton>
              </Show>
              <div class="agent-routines-heading">
                <Dialog.Title as="h2" class="agent-routines-title">
                  {headerTitle()}
                </Dialog.Title>
                <Show when={headerOwnerMeta()}>
                  {(meta) => (
                    <span class="agent-routines-owner-meta">
                      <Show when={props.agent}>
                        {(agent) => (
                          <span class="agent-routines-owner-avatar" aria-hidden="true">
                            <AgentAvatar
                              seed={agent().avatarSeed}
                              hue={agent().avatarHue}
                              color={agent().avatarColor}
                              url={agent().avatarUrl ?? null}
                            />
                          </span>
                        )}
                      </Show>
                      <span>{meta()}</span>
                    </span>
                  )}
                </Show>
              </div>
              <div class="agent-routines-header-actions">
                <Show when={!draft() && !isDirect() && !loading() && routines().length > 0}>
                  <Button
                    variant="outline"
                    type="button"
                    size="xs"
                    class="agent-routines-new-btn"
                    onClick={() => createDraft()}
                  >
                    <Plus aria-hidden="true" />
                    {t("routine.settings.newShort")}
                  </Button>
                </Show>
                <IconButton
                  variant="ghost"
                  type="button"
                  size="icon-xs"
                  class="agent-routines-icon-btn"
                  label={t("common.close")}
                  disabled={saving()}
                  onClick={() => requestExit("close")}
                >
                  <X aria-hidden="true" />
                </IconButton>
              </div>
            </header>

            <div
              ref={scrollFades.bind}
              class={["agent-routines-body", scrollFades.classes()]}
              onScroll={scrollFades.measure}
            >
              <Show
                when={draft()}
                fallback={
                  <Show
                    when={!isDirect()}
                    fallback={
                      <Show
                        when={loading()}
                        fallback={
                          <Show when={error()}>
                            {(message) => (
                              <p class="agent-routines-loading agent-settings-save-error" role="alert">
                                {message()}
                              </p>
                            )}
                          </Show>
                        }
                      >
                        <p class="agent-routines-empty agent-routines-loading">{t("routine.settings.loading")}</p>
                      </Show>
                    }
                  >
                    <Show
                      when={!loading()}
                      fallback={
                        <p class="agent-routines-empty agent-routines-loading">{t("routine.settings.loading")}</p>
                      }
                    >
                      <Show
                        when={routines().length > 0}
                        fallback={
                          <div class="agent-routines-empty-state">
                            <span class="agent-routines-empty-icon" aria-hidden="true">
                              <Zap />
                            </span>
                            <strong class="agent-routines-empty-heading">{t("routine.settings.emptyTitle")}</strong>
                            <p class="agent-routines-empty-desc">
                              {ownerLabel()
                                ? t("routine.settings.emptyDescriptionOwner", { name: ownerLabel() ?? "" })
                                : t("routine.settings.emptyDescription")}
                            </p>
                            <Button
                              type="button"
                              size="sm"
                              class="agent-routines-empty-cta"
                              onClick={() => createDraft()}
                            >
                              <Plus aria-hidden="true" />
                              {t("routine.settings.createTitle")}
                            </Button>
                          </div>
                        }
                      >
                        <div class="agent-routines-list">
                          <For each={listedRoutines()} keyed={(routine) => routine.id}>
                            {(routine) => {
                              const webhookOnly = () => isWebhookRecord(routine());
                              const rowIcon = () => (
                                <span class="agent-routine-row-icon" aria-hidden="true">
                                  <Show when={!routineCompleted(routine())} fallback={<CircleCheck />}>
                                    <Show when={webhookOnly()} fallback={<Clock3 />}>
                                      <Link />
                                    </Show>
                                  </Show>
                                </span>
                              );
                              const rowCopy = () => (
                                <span class="agent-routine-row-copy">
                                  <strong>{routine().name}</strong>
                                  <small>{renderRoutineSubtitle(routine(), latestRunStatus(), text)}</small>
                                </span>
                              );
                              return (
                                <div class="agent-routine-list-item">
                                  <Show
                                    when={!webhookOnly()}
                                    fallback={
                                      <div class="agent-routine-row-readonly">
                                        {rowIcon()}
                                        {rowCopy()}
                                      </div>
                                    }
                                  >
                                    <Button
                                      variant="ghost"
                                      type="button"
                                      class="agent-routine-row"
                                      onClick={() => openRoutine(routine())}
                                    >
                                      {rowIcon()}
                                      {rowCopy()}
                                    </Button>
                                  </Show>
                                  {/* Legacy webhook records stay read-only; completed one-time routines need a new date in the editor. */}
                                  <Switch
                                    class="agent-routine-row-switch"
                                    aria-label={routine().name}
                                    checked={routine().active}
                                    disabled={
                                      webhookOnly() || routineCompleted(routine()) || togglingIds().has(routine().id)
                                    }
                                    onChange={(active) => void setRoutineActive(routine(), active)}
                                  />
                                </div>
                              );
                            }}
                          </For>
                        </div>
                      </Show>
                    </Show>
                  </Show>
                }
              >
                {(current) => (
                  <div class="agent-routine-editor">
                    <div class="agent-routine-field">
                      <label for="agent-routine-name-input" class="agent-routine-field-label">
                        {t("routine.settings.name")}
                      </label>
                      <Input
                        id="agent-routine-name-input"
                        class="agent-routine-field-input"
                        value={current().name}
                        placeholder={t("routine.settings.namePlaceholder")}
                        maxlength={INPUT_LIMITS.routineName}
                        invalid={showErrors() && !current().name.trim()}
                        aria-describedby={
                          showErrors() && !current().name.trim() ? "agent-routine-name-error" : undefined
                        }
                        onValueChange={(name) => changeDraft((value) => ({ ...value, name }))}
                      />
                      <Show when={showErrors() && !current().name.trim()}>
                        <Text
                          as="p"
                          id="agent-routine-name-error"
                          variant="caption"
                          tone="danger"
                          class="agent-routine-field-error"
                        >
                          {t("routine.settings.nameRequired")}
                        </Text>
                      </Show>
                    </div>

                    <div class="agent-routine-field">
                      <span id="agent-routine-frequency-label" class="agent-routine-field-label">
                        {t("routine.settings.howOften")}
                      </span>
                      <fieldset class="agent-routine-freq-seg" aria-labelledby="agent-routine-frequency-label">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          class={["agent-routine-freq-btn", { "is-active": current().uiFrequency === "daily" }]}
                          aria-pressed={current().uiFrequency === "daily" ? "true" : "false"}
                          onClick={() => selectFrequency("daily")}
                        >
                          {t("routine.kind.daily")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          class={["agent-routine-freq-btn", { "is-active": current().uiFrequency === "weekly" }]}
                          aria-pressed={current().uiFrequency === "weekly" ? "true" : "false"}
                          onClick={() => selectFrequency("weekly")}
                        >
                          {t("routine.kind.weekly")}
                        </Button>
                        <Show when={props.port.onceSchedule}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            class={["agent-routine-freq-btn", { "is-active": current().uiFrequency === "once" }]}
                            aria-pressed={current().uiFrequency === "once" ? "true" : "false"}
                            onClick={() => selectFrequency("once")}
                          >
                            {t("routine.settings.kindOnce")}
                          </Button>
                        </Show>
                      </fieldset>
                    </div>

                    <Show when={current().uiFrequency === "weekly"}>
                      <fieldset class="agent-routine-days" aria-label={t("routine.weekday.days")}>
                        <For each={WEEKDAYS_MONDAY_FIRST}>
                          {(day) => {
                            const selectedDays = () => currentWeeklyDays(current().scheduleDraft);
                            const selected = () => selectedDays().includes(day);
                            return (
                              <Button
                                type="button"
                                variant="ghost"
                                class={["agent-routine-day-pill", { "is-selected": selected() }]}
                                aria-label={routineWeekdayName(day, text)}
                                aria-pressed={selected() ? "true" : "false"}
                                title={
                                  selected() && selectedDays().length === 1
                                    ? t("routine.weekday.oneRequired")
                                    : undefined
                                }
                                onClick={() => toggleWeekday(day)}
                              >
                                {routineWeekdayInitial(day, text)}
                              </Button>
                            );
                          }}
                        </For>
                      </fieldset>
                    </Show>

                    <Show
                      when={current().uiFrequency !== "advanced"}
                      fallback={
                        <RoutineSchedulePicker
                          schedule={current().scheduleDraft}
                          kinds={scheduleKinds()}
                          onChange={(scheduleDraft) =>
                            changeDraft((value) => ({
                              ...reopened(withSchedule(value, scheduleDraft)),
                              uiFrequency: uiFrequencyOf(scheduleDraft),
                            }))
                          }
                        />
                      }
                    >
                      <div class="agent-routine-field">
                        <span class="agent-routine-field-label">{t("routine.picker.time")}</span>
                        <div class="agent-routine-when-row">
                          <Show when={onceDraftOf(current().scheduleDraft)}>
                            {(onceDraft) => (
                              <div class="agent-routine-picker-box">
                                <Calendar class="agent-routine-picker-icon" aria-hidden="true" />
                                <RoutineDateField
                                  value={onceDraft().date}
                                  today={new Date()}
                                  onChange={changeOnceDate}
                                />
                              </div>
                            )}
                          </Show>
                          <div class="agent-routine-picker-box">
                            <Clock3 class="agent-routine-picker-icon" aria-hidden="true" />
                            <RoutineTimeField
                              label={t("routine.picker.time")}
                              value={currentDraftTime(current().scheduleDraft)}
                              onChange={changeTime}
                            />
                          </div>
                          <div class="agent-routine-tz-box">{friendlyTimezoneLabel(activeTimezone(), text)}</div>
                        </div>
                      </div>
                    </Show>

                    <div class="agent-routine-field">
                      <label for="agent-routine-instruction-input" class="agent-routine-field-label">
                        {t("routine.settings.whatToDo")}
                      </label>
                      <Textarea
                        id="agent-routine-instruction-input"
                        class="agent-routine-instruction-textarea"
                        invalid={showErrors() && !current().instruction.trim()}
                        value={current().instruction}
                        placeholder={
                          props.port.ownerNoun === "channel"
                            ? t("routine.settings.instructionPlaceholderChannel")
                            : t("routine.settings.instructionPlaceholderAgent")
                        }
                        maxlength={INPUT_LIMITS.routineInstruction}
                        aria-describedby={
                          showErrors() && !current().instruction.trim() ? "agent-routine-instruction-error" : undefined
                        }
                        onValueChange={(instruction) => changeDraft((value) => ({ ...value, instruction }))}
                      />
                      <Show when={showErrors() && !current().instruction.trim()}>
                        <Text
                          as="p"
                          id="agent-routine-instruction-error"
                          variant="caption"
                          tone="danger"
                          class="agent-routine-field-error"
                        >
                          {t("routine.settings.instructionRequired")}
                        </Text>
                      </Show>
                    </div>

                    <Show when={hasMoreSettings(current())}>
                      <div class="agent-routine-more">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          class="agent-routine-more-toggle"
                          aria-expanded={moreOpen() ? "true" : "false"}
                          onClick={() => setMoreOpen((open) => !open)}
                        >
                          <ChevronDown
                            class={moreOpen() ? "agent-routine-more-chevron is-open" : "agent-routine-more-chevron"}
                            aria-hidden="true"
                          />
                          {t("routine.settings.moreSettings")}
                        </Button>
                        <Show when={moreOpen()}>
                          <div class="agent-routine-more-content">
                            {/* The host does not skip a one-time run at a spent plan: it waits, so the reminder is not lost. */}
                            <Show when={props.port.limitPolicy && current().uiFrequency !== "once"}>
                              <div class="settings-field">
                                <span id="agent-routine-limit-policy-label">{t("routine.settings.limitPolicy")}</span>
                                <Select<RoutineLimitPolicy>
                                  options={[...ROUTINE_LIMIT_POLICIES]}
                                  value={current().limitPolicy}
                                  onChange={(limitPolicy) => {
                                    if (limitPolicy) changeDraft((value) => ({ ...value, limitPolicy }));
                                  }}
                                  itemComponent={(item) => (
                                    <SelectItem item={item.item}>
                                      {t(LIMIT_POLICY_LABELS[item.item.rawValue])}
                                    </SelectItem>
                                  )}
                                >
                                  <SelectTrigger aria-labelledby="agent-routine-limit-policy-label">
                                    <SelectValue<RoutineLimitPolicy>>
                                      {(state) => t(LIMIT_POLICY_LABELS[state.selectedOption()])}
                                    </SelectValue>
                                  </SelectTrigger>
                                  <SelectContent />
                                </Select>
                              </div>
                            </Show>

                            <Show when={props.port.missedPolicy}>
                              <div class="settings-field">
                                <span id="agent-routine-missed-policy-label">{t("routine.settings.missedPolicy")}</span>
                                <Select<RoutineMissedPolicy>
                                  options={[...ROUTINE_MISSED_POLICIES]}
                                  value={current().missedPolicy}
                                  onChange={(missedPolicy) => {
                                    if (missedPolicy) changeDraft((value) => ({ ...value, missedPolicy }));
                                  }}
                                  itemComponent={(item) => (
                                    <SelectItem item={item.item}>
                                      {t(MISSED_POLICY_LABELS[item.item.rawValue])}
                                    </SelectItem>
                                  )}
                                >
                                  <SelectTrigger aria-labelledby="agent-routine-missed-policy-label">
                                    <SelectValue<RoutineMissedPolicy>>
                                      {(state) => t(MISSED_POLICY_LABELS[state.selectedOption()])}
                                    </SelectValue>
                                  </SelectTrigger>
                                  <SelectContent />
                                </Select>
                              </div>
                            </Show>

                            <Show when={props.port.results && (resultOptions().length > 0 || savedDestination())}>
                              <RoutineResultDestinationField
                                options={resultOptions()}
                                saved={savedDestination()}
                                value={
                                  current().destination === undefined
                                    ? savedDestination()
                                    : (current().destination ?? null)
                                }
                                onChange={(destination) => changeDraft((value) => ({ ...value, destination }))}
                              />
                            </Show>

                            <Show when={props.port.runCommand && current().id}>
                              <div>
                                <Button variant="outline" type="button" size="sm" onClick={() => void copyRunCommand()}>
                                  {t("routine.settings.copyRunCommand")}
                                </Button>
                              </div>
                            </Show>

                            <Show when={props.port.ownerNoun !== "channel"}>
                              <Text variant="caption" tone="muted">
                                {t("routine.settings.instructionNoUpdateHint")}
                              </Text>
                            </Show>
                          </div>
                        </Show>
                      </div>
                    </Show>

                    <Show when={current().id !== null && runs().length > 0}>
                      <RoutineRunHistory
                        runs={runs()}
                        onOpenRun={props.onOpenRun ? requestOpenRun : undefined}
                        deliveries={deliveryHistory()}
                      />
                    </Show>
                  </div>
                )}
              </Show>

              <Show when={inlineError()}>
                {(message) => (
                  <p class="agent-settings-save-error" role="alert">
                    {message()}
                  </p>
                )}
              </Show>
            </div>

            <Show when={draft()}>
              {(current) => (
                <footer class="agent-routine-modal-footer">
                  <SwitchField
                    class="agent-routine-active-toggle"
                    label={t("routine.settings.enable")}
                    checked={current().active}
                    onChange={(active) => changeDraft((value) => ({ ...value, active }))}
                  />
                  <div class="agent-routine-footer-actions">
                    <Show
                      when={!confirmDelete()}
                      fallback={
                        <>
                          <Button
                            variant="destructive"
                            type="button"
                            size="sm"
                            loading={deleting()}
                            loadingLabel={t("routine.settings.deleting")}
                            onClick={() => void deleteRoutine()}
                          >
                            {t("routine.settings.deleteNow")}
                          </Button>
                          <Button
                            variant="outline"
                            type="button"
                            size="sm"
                            disabled={deleting()}
                            onClick={() => setConfirmDelete(false)}
                          >
                            {t("common.cancel")}
                          </Button>
                        </>
                      }
                    >
                      <Show when={current().id !== null}>
                        <Button
                          variant="destructive-ghost"
                          type="button"
                          size="sm"
                          class="agent-routine-delete-btn"
                          onClick={() => setConfirmDelete(true)}
                        >
                          {t("common.delete")}
                        </Button>
                        <Button
                          variant="outline"
                          type="button"
                          size="sm"
                          class="agent-routine-test-btn"
                          disabled={dirty() || !validDraft(current())}
                          loading={testing()}
                          loadingLabel={t("routine.settings.starting")}
                          onClick={() => void testRun()}
                        >
                          {t("routine.settings.testRun")}
                        </Button>
                      </Show>
                      <Button
                        type="button"
                        size="sm"
                        class="agent-routine-save-btn"
                        disabled={current().id !== null && !dirty()}
                        loading={saving()}
                        loadingLabel={t("common.saving")}
                        onClick={() => void saveDraft()}
                      >
                        {t("common.save")}
                      </Button>
                    </Show>
                  </div>
                </footer>
              )}
            </Show>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <ConfirmDialog
        open={pendingExit() !== null}
        onCancel={() => setPendingExit(null)}
        onConfirm={discardChanges}
        title={t("routine.settings.discardTitle")}
        description={t("routine.settings.discardDescription")}
        confirmLabel={t("routine.settings.discardConfirm")}
        cancelLabel={t("routine.settings.keepEditing")}
        initialFocus="cancel"
      />
    </>
  );
}

function isWebhookRecord(routine: RoutineEditorRecord): boolean {
  return isEventRoutine(routine) && routine.trigger.kind === "webhook";
}

function routineCompleted(routine: RoutineEditorRecord): boolean {
  if (isWebhookRecord(routine)) return false;
  return routineOnceCompleted({
    active: routine.active,
    timezone: routine.timezone,
    schedule: routineScheduleOf(routine),
    updatedAt: routine.updatedAt,
  });
}

function sameRoutineDays(days: readonly number[], expected: readonly number[]): boolean {
  return days.length === expected.length && expected.every((day) => days.includes(day));
}

function uiFrequencyOf(scheduleDraft: RoutineScheduleDraft): UiFrequency {
  if (scheduleDraft.kind === "once") return "once";
  if (scheduleDraft.kind === "weekly") return "weekly";
  if (scheduleDraft.kind === "daily") {
    return sameRoutineDays(scheduleDraft.days, ROUTINE_EVERY_DAY) ? "daily" : "weekly";
  }
  return "advanced";
}

function scheduleFieldsOf(
  routine: RoutineEditorRecord,
): Pick<RoutineDraft, "schedule" | "scheduleDraft" | "uiFrequency"> {
  const schedule = structuredClone(routineScheduleOf(routine));
  const scheduleDraft = routineScheduleToDraft(schedule);
  return {
    schedule,
    scheduleDraft,
    uiFrequency: uiFrequencyOf(scheduleDraft),
  };
}

function onceDraftOf(draft: RoutineScheduleDraft): Extract<RoutineScheduleDraft, { kind: "once" }> | false {
  return draft.kind === "once" ? draft : false;
}

function currentDraftTime(scheduleDraft: RoutineScheduleDraft): string {
  return "time" in scheduleDraft ? scheduleDraft.time : "09:00";
}

function currentWeeklyDays(scheduleDraft: RoutineScheduleDraft): number[] {
  if (scheduleDraft.kind === "weekly") return [scheduleDraft.weekday];
  if (scheduleDraft.kind === "daily") return scheduleDraft.days;
  return [1];
}

function weeklyDaysForSwitch(scheduleDraft: RoutineScheduleDraft): number[] {
  if (scheduleDraft.kind === "weekly") return [scheduleDraft.weekday];
  if (scheduleDraft.kind === "daily" && !sameRoutineDays(scheduleDraft.days, ROUTINE_EVERY_DAY)) {
    return scheduleDraft.days;
  }
  return [1];
}

function scheduleFromWeeklyDays(days: number[], time: string): RoutineSchedule {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 1 && sorted[0] !== undefined) {
    return { kind: "weekly", weekday: sorted[0], time };
  }
  return routineScheduleFromDraft({ kind: "daily", days: sorted, time });
}

/**
 * The draft with a new schedule. A switch to a one-time run also runs it when crew bot opens after
 * its time, so a reminder is not lost; the person can still choose to skip it.
 */
function withSchedule(value: RoutineDraft, scheduleDraft: RoutineScheduleDraft): RoutineDraft {
  const missedPolicy =
    scheduleDraft.kind === "once" && value.scheduleDraft.kind !== "once" ? "run-once" : value.missedPolicy;
  return {
    ...value,
    schedule: routineScheduleFromDraft(scheduleDraft),
    scheduleDraft,
    missedPolicy,
  };
}

function validDraft(draft: RoutineDraft): boolean {
  if (!draft.name.trim() || !draft.instruction.trim()) return false;
  return routineDraftProblem(draft.scheduleDraft) === null;
}

function isBlankNewDraft(draft: RoutineDraft): boolean {
  return draft.id === null && !draft.name.trim() && !draft.instruction.trim();
}

function safeTimeZone(timeZone: string | undefined): string {
  const candidate = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

function friendlyTimezoneLabel(timeZone: string, text: TextValue): string {
  const zone = safeTimeZone(timeZone);
  const now = new Date();
  const locale = text.locale();
  let offset = "UTC";
  try {
    const rawOffset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
      .formatToParts(now)
      .find((part) => part.type === "timeZoneName")?.value;
    if (rawOffset) {
      offset = rawOffset === "GMT" || rawOffset === "GMT+0" ? "UTC" : rawOffset.replace(/^GMT/u, "UTC");
    }
  } catch {
    offset = "UTC";
  }
  if (zone === "UTC" || zone === "Etc/UTC") return "UTC";
  let genericName = zone.split("/").at(-1)?.replaceAll("_", " ") ?? zone;
  try {
    const formatted = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "longGeneric" })
      .formatToParts(now)
      .find((part) => part.type === "timeZoneName")?.value;
    if (formatted && !formatted.startsWith("GMT") && !formatted.startsWith("UTC")) {
      genericName = locale === "zh" ? formatted.replace("标准时间", "时间") : formatted;
    }
  } catch {
    // Keep city fallback.
  }
  return text.t("routine.settings.timezoneHint", { zone: genericName, offset });
}

function nextRunDateLabel(routine: RoutineEditorRecord, text: TextValue): string | null {
  if (!routine.active || isWebhookRecord(routine)) return null;
  const schedule = routineScheduleOf(routine);
  if (schedule.kind === "once") return null;
  const timeZone = safeTimeZone(routine.timezone);
  let date: Date | null = null;
  if (!isEventRoutine(routine)) {
    const parsed = new Date(routine.trigger.nextRunAt);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  } else {
    try {
      date = nextRoutineOccurrence(schedule, timeZone, new Date());
    } catch {
      date = null;
    }
  }
  if (!date) return null;
  const formatted = text.format.date(date, { month: "short", day: "numeric", timeZone });
  return text.t("routine.settings.nextRunShort", { date: formatted });
}

function renderRoutineSubtitle(
  routine: RoutineEditorRecord,
  latestStatus: ReadonlyMap<string, RoutineRunStatus>,
  text: TextValue,
) {
  const { t } = text;
  const summary = routineListSummary(routine, text);
  if (isWebhookRecord(routine)) {
    return `${summary} · ${t("routine.settings.readOnly")}`;
  }
  if (routineCompleted(routine)) {
    return `${summary} · ${t("routine.calendar.completed")}`;
  }
  if (!routine.active) {
    return `${summary} · ${t("routine.settings.paused")}`;
  }
  if (latestStatus.get(routine.id) === "failed") {
    return (
      <>
        {`${summary} · `}
        <span class="agent-routine-meta-danger">{t("routine.settings.lastRunFailed")}</span>
      </>
    );
  }
  const nextLabel = nextRunDateLabel(routine, text);
  return nextLabel ? `${summary} · ${nextLabel}` : summary;
}

function trackRoutineAction(
  analytics: DesktopAnalyticsScope,
  action: "create" | "update" | "delete" | "test",
  schedule: RoutineSchedule,
  startedAt: number,
  result: "succeeded" | "failed",
  error?: unknown,
): void {
  analytics.track("routine_action", {
    action,
    trigger_type: schedule.kind,
    duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
    result,
    ...(result === "failed" ? { failure_code: webhookFailureCode(error, `${action}_failed`) } : {}),
  });
}
