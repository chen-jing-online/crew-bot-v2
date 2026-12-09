/**
 * One scheduler for every stick figure in the window. It runs a single animation frame loop at 30fps,
 * and only while some figure is acting: a screen of resting figures costs one timer and no frames.
 *
 * - Each action is drawn as the signature action (index 0) half the time and each other action a
 *   quarter of the time, drawn again while it equals the last action. So the same action never plays
 *   twice in a row, the signature plays more often than either other, and two other actions may follow
 *   each other directly.
 * - At rest each figure acts by itself every 15 to 25 seconds, and at most one figure in the window
 *   does so at a time. A figure whose turn comes while another is acting waits a new 15 to 25 seconds.
 * - Hover or click starts an action at once, unless the figure is already acting.
 * - A working figure acts one action after another. When it stops working it finishes the action.
 * - A hidden window pauses everything, and resumes where it left off.
 * - A figure that may not move (reduced motion, software rendering, a window in the background) never
 *   starts an action, and stops one it is in at the next frame.
 */

export const STICK_FRAME_MS = 1000 / 30;
export const STICK_IDLE_MIN_MS = 15_000;
export const STICK_IDLE_MAX_MS = 25_000;

export interface StickFrame {
  action: number;
  /** Progress through the action, 0..1. */
  k: number;
  elapsed: number;
}

export interface StickParticipant {
  /** The duration of each action, in milliseconds. */
  durations: readonly number[];
  motionAllowed: () => boolean;
  /** Called with each frame of an action, and with null when the figure returns to rest. */
  onFrame: (frame: StickFrame | null) => void;
}

export interface StickHandle {
  setWorking: (working: boolean) => void;
  /** Hover or click: act now unless already acting. */
  poke: () => void;
  /** Plays one given action now, unless the figure is already acting. */
  play: (action: number) => void;
  dispose: () => void;
}

export interface StickSchedulerEnvironment {
  now: () => number;
  random: () => number;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (handle: number) => void;
  setTimer: (callback: () => void, ms: number) => number;
  clearTimer: (handle: number) => void;
  visible: () => boolean;
  /** Subscribes to visibility changes and returns the unsubscribe function. */
  onVisibilityChange: (listener: () => void) => () => void;
}

type ActionKind = "idle" | "poke" | "working";

interface Entry {
  participant: StickParticipant;
  working: boolean;
  current: { action: number; start: number; kind: ActionKind } | null;
  last: number | null;
  idleAt: number;
}

/** One draw: the signature action half the time, the rest shared evenly by the others. */
function drawStickAction(actionCount: number, random: () => number): number {
  const roll = random();
  if (actionCount <= 1 || roll < 0.5) return 0;
  const others = actionCount - 1;
  return 1 + Math.min(others - 1, Math.floor(((roll - 0.5) / 0.5) * others));
}

/** The next action: drawn 50/25/25, and drawn again while it repeats the last one. */
export function pickStickAction(last: number | null, actionCount: number, random: () => number): number {
  if (actionCount <= 1) return 0;
  let next = drawStickAction(actionCount, random);
  while (next === last) next = drawStickAction(actionCount, random);
  return next;
}

export class StickScheduler {
  readonly #env: StickSchedulerEnvironment;
  readonly #entries = new Set<Entry>();
  #frame: number | null = null;
  #timer: number | null = null;
  #lastTick = Number.NEGATIVE_INFINITY;
  #pausedAt: number | null = null;
  #stopVisibility: (() => void) | null = null;

  constructor(env: StickSchedulerEnvironment) {
    this.#env = env;
  }

  /** Whether a frame loop is waiting for the next frame. Exposed for tests. */
  get animating(): boolean {
    return this.#frame !== null;
  }

  register(participant: StickParticipant): StickHandle {
    const entry: Entry = { participant, working: false, current: null, last: null, idleAt: this.#idleDelay() };
    if (this.#entries.size === 0) {
      this.#stopVisibility = this.#env.onVisibilityChange(() => this.#visibilityChanged());
      if (!this.#env.visible()) this.#pausedAt = this.#env.now();
    }
    this.#entries.add(entry);
    this.#armTimer();
    return {
      setWorking: (working) => {
        entry.working = working;
        if (working && !entry.current && !this.#paused) this.#start(entry, "working");
      },
      poke: () => {
        if (!entry.current && !this.#paused) this.#start(entry, "poke");
      },
      play: (action) => {
        if (!entry.current && !this.#paused) this.#start(entry, "poke", action);
      },
      dispose: () => {
        this.#entries.delete(entry);
        if (this.#entries.size === 0) {
          this.#stopVisibility?.();
          this.#stopVisibility = null;
          this.#pausedAt = null;
        }
        this.#armTimer();
        if (![...this.#entries].some((other) => other.current)) this.#stopFrames();
      },
    };
  }

  get #paused(): boolean {
    return this.#pausedAt !== null;
  }

  #idleDelay(): number {
    return this.#env.now() + STICK_IDLE_MIN_MS + this.#env.random() * (STICK_IDLE_MAX_MS - STICK_IDLE_MIN_MS);
  }

  #start(entry: Entry, kind: ActionKind, chosen?: number): void {
    if (!entry.participant.motionAllowed()) return;
    const count = entry.participant.durations.length;
    const action =
      chosen !== undefined && chosen >= 0 && chosen < count
        ? chosen
        : pickStickAction(entry.last, count, this.#env.random);
    entry.current = { action, start: this.#env.now(), kind };
    entry.participant.onFrame({ action, k: 0, elapsed: 0 });
    this.#armTimer();
    this.#requestFrame();
  }

  #finish(entry: Entry): void {
    const current = entry.current;
    entry.current = null;
    if (current) entry.last = current.action;
    entry.participant.onFrame(null);
    if (entry.working && entry.participant.motionAllowed()) {
      this.#start(entry, "working");
      return;
    }
    entry.idleAt = this.#idleDelay();
    this.#armTimer();
  }

  #armTimer(): void {
    if (this.#timer !== null) this.#env.clearTimer(this.#timer);
    this.#timer = null;
    if (this.#paused) return;
    let next = Number.POSITIVE_INFINITY;
    for (const entry of this.#entries) {
      if (!entry.current && !entry.working) next = Math.min(next, entry.idleAt);
    }
    if (next === Number.POSITIVE_INFINITY) return;
    this.#timer = this.#env.setTimer(() => this.#idleDue(), Math.max(0, next - this.#env.now()));
  }

  #idleDue(): void {
    this.#timer = null;
    const now = this.#env.now();
    const due = [...this.#entries]
      .filter((entry) => !entry.current && !entry.working && entry.idleAt <= now)
      .sort((a, b) => a.idleAt - b.idleAt);
    for (const entry of due) {
      const idleBusy = [...this.#entries].some((other) => other.current?.kind === "idle");
      if (idleBusy || !entry.participant.motionAllowed()) {
        entry.idleAt = this.#idleDelay();
        continue;
      }
      this.#start(entry, "idle");
    }
    this.#armTimer();
  }

  #requestFrame(): void {
    if (this.#frame !== null || this.#paused) return;
    this.#frame = this.#env.requestFrame(() => this.#tick());
  }

  #stopFrames(): void {
    if (this.#frame !== null) this.#env.cancelFrame(this.#frame);
    this.#frame = null;
  }

  #tick(): void {
    this.#frame = null;
    const now = this.#env.now();
    if (now - this.#lastTick >= STICK_FRAME_MS - 1) {
      this.#lastTick = now;
      for (const entry of [...this.#entries]) {
        const current = entry.current;
        if (!current) continue;
        const duration = entry.participant.durations[current.action] ?? 0;
        const elapsed = now - current.start;
        if (!entry.participant.motionAllowed() || duration <= 0 || elapsed >= duration) {
          this.#finish(entry);
          continue;
        }
        // An action that started this very moment already drew its first frame.
        if (elapsed <= 0) continue;
        entry.participant.onFrame({ action: current.action, k: elapsed / duration, elapsed });
      }
    }
    if ([...this.#entries].some((entry) => entry.current)) this.#requestFrame();
  }

  #visibilityChanged(): void {
    const now = this.#env.now();
    if (!this.#env.visible()) {
      if (this.#paused) return;
      this.#pausedAt = now;
      this.#stopFrames();
      this.#armTimer();
      return;
    }
    if (this.#pausedAt === null) return;
    const shift = now - this.#pausedAt;
    this.#pausedAt = null;
    for (const entry of this.#entries) {
      entry.idleAt += shift;
      if (entry.current) entry.current.start += shift;
    }
    for (const entry of this.#entries) {
      if (entry.working && !entry.current) this.#start(entry, "working");
    }
    this.#armTimer();
    if ([...this.#entries].some((entry) => entry.current)) this.#requestFrame();
  }
}

let shared: StickScheduler | null = null;

/** The window's scheduler. */
export function stickScheduler(): StickScheduler {
  shared ??= new StickScheduler({
    now: () => performance.now(),
    random: Math.random,
    requestFrame: (callback) => window.requestAnimationFrame(callback),
    cancelFrame: (handle) => window.cancelAnimationFrame(handle),
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: (handle) => window.clearTimeout(handle),
    visible: () => document.visibilityState !== "hidden",
    onVisibilityChange: (listener) => {
      document.addEventListener("visibilitychange", listener);
      return () => document.removeEventListener("visibilitychange", listener);
    },
  });
  return shared;
}
