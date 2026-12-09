import {
  pickStickAction,
  type StickFrame,
  StickScheduler,
  type StickSchedulerEnvironment,
} from "@crewbot/ui/features/agents/stick/stick-scheduler";
import { describe, expect, it } from "vitest";

/** A seeded random source, so each run sees the same rolls. */
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fake clock: timers and frames run only when the test advances time. */
class FakeEnvironment implements StickSchedulerEnvironment {
  time = 0;
  hidden = false;
  frameRequests = 0;
  readonly random = seededRandom(7);
  #nextHandle = 1;
  readonly #timers = new Map<number, { at: number; callback: () => void }>();
  readonly #frames = new Map<number, () => void>();
  readonly #visibility = new Set<() => void>();

  now = () => this.time;
  requestFrame = (callback: () => void) => {
    this.frameRequests += 1;
    const handle = this.#nextHandle++;
    this.#frames.set(handle, callback);
    return handle;
  };
  cancelFrame = (handle: number) => {
    this.#frames.delete(handle);
  };
  setTimer = (callback: () => void, ms: number) => {
    const handle = this.#nextHandle++;
    this.#timers.set(handle, { at: this.time + ms, callback });
    return handle;
  };
  clearTimer = (handle: number) => {
    this.#timers.delete(handle);
  };
  visible = () => !this.hidden;
  onVisibilityChange = (listener: () => void) => {
    this.#visibility.add(listener);
    return () => this.#visibility.delete(listener);
  };

  get pendingFrames(): number {
    return this.#frames.size;
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    for (const listener of this.#visibility) listener();
  }

  /** Advances time in 1000/60 ms display frames, running due timers and requested frames. */
  advance(ms: number): void {
    const end = this.time + ms;
    while (this.time < end) {
      this.time = Math.min(end, this.time + 1000 / 60);
      for (const [handle, timer] of [...this.#timers]) {
        if (timer.at <= this.time && this.#timers.has(handle)) {
          this.#timers.delete(handle);
          timer.callback();
        }
      }
      const frames = [...this.#frames.values()];
      this.#frames.clear();
      for (const frame of frames) frame();
    }
  }
}

interface Recorder {
  actions: number[];
  frames: number;
  allowed: boolean;
  onFrame: (frame: StickFrame | null) => void;
}

function recorder(): Recorder {
  const record: Recorder = {
    actions: [],
    frames: 0,
    allowed: true,
    onFrame: (frame) => {
      if (!frame) return;
      record.frames += 1;
      if (frame.k === 0) record.actions.push(frame.action);
    },
  };
  return record;
}

const DURATIONS = [2600, 2200, 2400];

/** The rules of a played sequence: no repeats, every action, other actions may meet, signature most often. */
function expectStickSequence(actions: readonly number[]): void {
  let othersMeet = false;
  for (let index = 1; index < actions.length; index += 1) {
    expect(actions[index]).not.toBe(actions[index - 1]);
    if (actions[index] !== 0 && actions[index - 1] !== 0) othersMeet = true;
  }
  expect(othersMeet).toBe(true);
  const count = (action: number) => actions.filter((value) => value === action).length;
  for (const action of [0, 1, 2]) expect(count(action)).toBeGreaterThan(0);
  expect(count(0)).toBeGreaterThan(count(1));
  expect(count(0)).toBeGreaterThan(count(2));
}

describe("pickStickAction", () => {
  it("never repeats, plays every action, lets two other actions meet, and favours the signature", () => {
    const random = seededRandom(42);
    const actions: number[] = [];
    let last: number | null = null;
    for (let index = 0; index < 1000; index += 1) {
      const next = pickStickAction(last, 3, random);
      actions.push(next);
      last = next;
    }
    expectStickSequence(actions);
  });

  it("weighs the first action 50/25/25", () => {
    const random = seededRandom(3);
    const counts = [0, 0, 0];
    for (let index = 0; index < 1000; index += 1) {
      const next = pickStickAction(null, 3, random);
      counts[next] = (counts[next] ?? 0) + 1;
    }
    expect(Math.abs((counts[0] ?? 0) / 1000 - 0.5)).toBeLessThanOrEqual(0.05);
    expect(Math.abs((counts[1] ?? 0) / 1000 - 0.25)).toBeLessThanOrEqual(0.05);
    expect(Math.abs((counts[2] ?? 0) / 1000 - 0.25)).toBeLessThanOrEqual(0.05);
  });
});

describe("StickScheduler", () => {
  it("plays 1000 working actions without repeats, favouring the signature", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const record = recorder();
    const handle = scheduler.register({ durations: DURATIONS, motionAllowed: () => true, onFrame: record.onFrame });
    handle.setWorking(true);
    while (record.actions.length < 1000) env.advance(1000);
    expectStickSequence(record.actions.slice(0, 1000));
  });

  it("lets at most one figure act by itself at a time", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const acting = new Set<number>();
    let most = 0;
    let started = 0;
    for (let index = 0; index < 50; index += 1) {
      scheduler.register({
        durations: DURATIONS,
        motionAllowed: () => true,
        onFrame: (frame) => {
          if (frame?.k === 0) started += 1;
          if (frame) acting.add(index);
          else acting.delete(index);
          most = Math.max(most, acting.size);
        },
      });
    }
    env.advance(5 * 60_000);
    expect(started).toBeGreaterThan(10);
    expect(most).toBe(1);
  });

  it("waits 15 to 25 seconds before acting by itself", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const record = recorder();
    scheduler.register({ durations: DURATIONS, motionAllowed: () => true, onFrame: record.onFrame });
    env.advance(14_900);
    expect(record.actions).toEqual([]);
    env.advance(10_200);
    expect(record.actions.length).toBe(1);
  });

  it("never starts an action under reduced motion", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const record = recorder();
    const handle = scheduler.register({
      durations: DURATIONS,
      motionAllowed: () => false,
      onFrame: record.onFrame,
    });
    handle.poke();
    handle.setWorking(true);
    env.advance(120_000);
    expect(record.frames).toBe(0);
    expect(env.frameRequests).toBe(0);
  });

  it("requests no frames while every figure rests", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    for (let index = 0; index < 50; index += 1) {
      scheduler.register({ durations: DURATIONS, motionAllowed: () => true, onFrame: () => {} });
    }
    env.advance(14_000);
    expect(env.frameRequests).toBe(0);
    expect(scheduler.animating).toBe(false);
  });

  it("runs at about 30 frames a second while acting, then stops requesting frames", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const record = recorder();
    const handle = scheduler.register({ durations: DURATIONS, motionAllowed: () => true, onFrame: record.onFrame });
    handle.poke();
    env.advance(3000);
    const duration = DURATIONS[record.actions[0] ?? 0] ?? 0;
    expect(record.frames).toBeGreaterThan((duration / 1000) * 28);
    expect(record.frames).toBeLessThan((duration / 1000) * 32);
    expect(scheduler.animating).toBe(false);
    expect(env.pendingFrames).toBe(0);
  });

  it("plays a chosen action once, and not under reduced motion", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const record = recorder();
    const handle = scheduler.register({
      durations: DURATIONS,
      motionAllowed: () => record.allowed,
      onFrame: record.onFrame,
    });
    handle.play(2);
    env.advance(3000);
    expect(record.actions).toEqual([2]);
    record.allowed = false;
    handle.play(1);
    env.advance(3000);
    expect(record.actions).toEqual([2]);
  });

  it("does not interrupt an action on hover", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const record = recorder();
    const handle = scheduler.register({ durations: DURATIONS, motionAllowed: () => true, onFrame: record.onFrame });
    handle.poke();
    env.advance(500);
    handle.poke();
    handle.poke();
    expect(record.actions.length).toBe(1);
  });

  it("finishes the current action when work stops", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const ends: number[] = [];
    const record = recorder();
    const handle = scheduler.register({
      durations: [2000, 2000, 2000],
      motionAllowed: () => true,
      onFrame: (frame) => {
        record.onFrame(frame);
        if (!frame) ends.push(env.time);
      },
    });
    handle.setWorking(true);
    env.advance(4500);
    expect(record.actions.length).toBe(3);
    handle.setWorking(false);
    env.advance(3000);
    expect(record.actions.length).toBe(3);
    expect(ends.at(-1)).toBeGreaterThanOrEqual(6000);
  });

  it("pauses while the window is hidden", () => {
    const env = new FakeEnvironment();
    const scheduler = new StickScheduler(env);
    const record = recorder();
    const handle = scheduler.register({ durations: DURATIONS, motionAllowed: () => true, onFrame: record.onFrame });
    handle.poke();
    env.advance(1000);
    const framesBefore = record.frames;
    env.setHidden(true);
    env.advance(60_000);
    expect(record.frames).toBe(framesBefore);
    expect(record.actions.length).toBe(1);
    env.setHidden(false);
    env.advance(100);
    expect(record.frames).toBeGreaterThan(framesBefore);
  });
});
