import type { Decision } from "../types.ts";

// Oldest first; the id breaks ties so the order never depends on input order.
export function oldestFirst(a: Decision, b: Decision): number {
  return b.idleHours - a.idleHours || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// Archive mode only: at most `max` archive decisions stand, the oldest ones.
// The rest become keep with rule over-cap.
export function applyCap(decisions: readonly Decision[], max: number): readonly Decision[] {
  const limit = Math.max(0, Math.floor(max));
  const over = new Set(
    decisions
      .filter((d) => d.verdict === "archive")
      .toSorted(oldestFirst)
      .slice(limit)
      .map((d) => d.id),
  );
  if (over.size === 0) return decisions;
  return decisions.map((d) =>
    over.has(d.id)
      ? {
          ...d,
          verdict: "keep",
          rule: "over-cap",
          reason: `It would be archived, but a run archives at most ${limit} sessions and older ones go first.`,
          decidedBy: "rules",
          flags: [],
        }
      : d,
  );
}
