import {
  type HostTurnLimit,
  type HostTurnLimits,
  type HostTurnLimitsInput,
  isHostTurnLimit,
} from "@crewbot/contracts/ipc";
import { isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { Effect } from "effect";
import { type PreferenceFileFailure, PreferenceStore } from "./preference-file";

/**
 * The turn limit of this host, which an owner or admin sets in Server Settings. Null keeps it at
 * its default, and "unlimited" sets no limit: the total follows the memory of a server (no limit on
 * a desktop computer). The backend reads it at each drain, so it is held in memory after `load`.
 *
 * A file that is missing or unreadable as JSON reads as the default, and a value out of range reads
 * as its default.
 */
export class HostTurnLimitsPreferenceStore {
  readonly #store: PreferenceStore<HostTurnLimitsInput>;
  readonly #automaticTurnLimit: () => number | null;
  readonly #listeners = new Set<(limits: HostTurnLimits) => void>();

  /** `automaticTurnLimit`: the limit that the memory of this computer sets, or null for no limit. */
  constructor(path: string, automaticTurnLimit: () => number | null) {
    this.#store = new PreferenceStore<HostTurnLimitsInput>({
      path,
      defaultValue: { turnLimit: null },
      decode: (parsed) =>
        isDynamicRecord(parsed) && parsed.version === 1
          ? {
              turnLimit: isHostTurnLimit(parsed.turnLimit) ? parsed.turnLimit : null,
            }
          : null,
    });
    this.#automaticTurnLimit = automaticTurnLimit;
  }

  load(): Effect.Effect<void, PreferenceFileFailure> {
    return this.#store.load();
  }

  get(): HostTurnLimits {
    const { turnLimit } = this.#store.get();
    return {
      turnLimit,
      automaticTurnLimit: this.#automaticTurnLimit(),
    };
  }

  /**
   * The total that an owner or admin set, "unlimited" for no limit, or null for automatic: the backend
   * then asks the memory.
   */
  turnLimit(): HostTurnLimit | null {
    return this.#store.get().turnLimit;
  }

  /** The caller reads the input with `parseHostTurnLimitsInput` first. */
  readonly set = Effect.fn("HostTurnLimitsPreference.set")(({ turnLimit }: HostTurnLimitsInput) =>
    this.#store.set({ turnLimit }).pipe(
      Effect.map(() => {
        const saved = this.get();
        for (const listener of this.#listeners) listener(saved);
        return saved;
      }),
    ),
  );

  /** Called after each save, so the backend starts the turns that a higher limit lets start. */
  onChange(listener: (limits: HostTurnLimits) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
