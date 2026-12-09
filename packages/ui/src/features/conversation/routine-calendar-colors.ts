/**
 * The colour of a routine on the schedule page. Four routines take one of the four chart colours;
 * the rest share the muted text colour, so a crowded month stays readable.
 */
export type RoutineColorSlot = "1" | "2" | "3" | "4" | "muted";

const SLOTS = ["1", "2", "3", "4"] as const;

/** A small, stable string hash (FNV-1a), so a routine id maps to the same preferred slot everywhere. */
function hashId(id: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index++) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Gives each routine a colour slot that depends only on the set of routine ids, never on the view,
 * the month or the order the host sends them in. Each id prefers the slot its hash names; ids are
 * placed in sorted order, and an id whose slot is taken moves to the next free one. After four,
 * the slots run out and the rest are muted.
 */
export function routineColorSlots(routineIds: readonly string[]): Map<string, RoutineColorSlot> {
  const result = new Map<string, RoutineColorSlot>();
  const taken = new Set<number>();
  const ids = [...new Set(routineIds)].sort();
  for (const id of ids) {
    if (taken.size >= SLOTS.length) {
      result.set(id, "muted");
      continue;
    }
    let slot = hashId(id) % SLOTS.length;
    while (taken.has(slot)) slot = (slot + 1) % SLOTS.length;
    taken.add(slot);
    result.set(id, SLOTS[slot] ?? "muted");
  }
  return result;
}
