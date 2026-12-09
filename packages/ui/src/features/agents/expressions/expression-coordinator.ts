/**
 * Coordinates working-state loop animations across all expression avatars so at most one working
 * avatar animates continuously at any time, handing off cleanly when the active one finishes or unmounts.
 */
export interface ExpressionWorkingParticipant {
  motionAllowed: () => boolean;
  onActiveChange: (active: boolean) => void;
}

export interface ExpressionWorkingHandle {
  setWorking: (working: boolean) => void;
  syncMotion: () => void;
  dispose: () => void;
}

interface Entry {
  participant: ExpressionWorkingParticipant;
  working: boolean;
  active: boolean;
}

export class ExpressionWorkingCoordinator {
  readonly #entries = new Set<Entry>();

  get activeCount() {
    let count = 0;
    for (const entry of this.#entries) {
      if (entry.active) count += 1;
    }
    return count;
  }

  register(participant: ExpressionWorkingParticipant): ExpressionWorkingHandle {
    const entry: Entry = { participant, working: false, active: false };
    this.#entries.add(entry);
    return {
      setWorking: (working) => {
        if (entry.working === working) return;
        entry.working = working;
        this.#recompute();
      },
      syncMotion: () => {
        this.#recompute();
      },
      dispose: () => {
        const wasActive = entry.active;
        entry.working = false;
        entry.active = false;
        this.#entries.delete(entry);
        if (wasActive) entry.participant.onActiveChange(false);
        this.#recompute();
      },
    };
  }

  #recompute(): void {
    let winner: Entry | null = null;
    for (const entry of this.#entries) {
      if (entry.working && entry.participant.motionAllowed()) {
        winner = entry;
        break;
      }
    }
    for (const entry of [...this.#entries]) {
      const next = entry === winner;
      if (entry.active === next) continue;
      entry.active = next;
      entry.participant.onActiveChange(next);
    }
  }
}

let shared: ExpressionWorkingCoordinator | null = null;

/** Shared per-window coordinator enforcing a single active looping expression avatar on screen. */
export function expressionWorkingCoordinator(): ExpressionWorkingCoordinator {
  shared ??= new ExpressionWorkingCoordinator();
  return shared;
}
