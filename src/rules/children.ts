import type { Decision, RuleId, Session } from "../types.ts";

// Decisions made by a protection other than open-child. They never change.
const FIXED: ReadonlySet<RuleId> = new Set<RuleId>([
  "self",
  "running",
  "protected",
  "scheduled-wake",
  "untrusted-device",
]);

function childrenByParent(sessions: readonly Session[]): ReadonlyMap<string, readonly string[]> {
  const map = new Map<string, string[]>();
  for (const s of sessions) {
    if (s.parentId === null || s.parentId === s.id) continue;
    const list = map.get(s.parentId);
    if (list === undefined) map.set(s.parentId, [s.id]);
    else list.push(s.id);
  }
  return map;
}

// Rule 6, open-child, as a fixed point over `sessions` (the open ones). A session with
// an open child that this plan does not archive is kept. Starting from every would-be
// archive, a parent drops out of the archive set while any child is outside it, and the
// pass repeats until nothing changes, so a chain resolves from the leaves up. A parent
// whose children are all archived this run keeps the verdict it earned on its own.
// Decisions that no longer archive are relabelled open-child when a child holds them.
export function holdParents(
  sessions: readonly Session[],
  decisions: readonly Decision[],
): readonly Decision[] {
  const children = childrenByParent(sessions);
  const open = new Set(sessions.map((s) => s.id));
  const archived = new Set(decisions.filter((d) => d.verdict === "archive").map((d) => d.id));
  const heldBy = (id: string): string | null =>
    (children.get(id) ?? []).find((c) => open.has(c) && !archived.has(c)) ?? null;

  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...archived]) {
      if (heldBy(id) !== null) {
        archived.delete(id);
        changed = true;
      }
    }
  }

  return decisions.map((d) => {
    if (FIXED.has(d.rule)) return d;
    const child = heldBy(d.id);
    if (child === null) return d;
    return {
      ...d,
      verdict: "keep",
      rule: "open-child",
      reason: `Its child session ${child} is still open and is not being archived.`,
      decidedBy: "rules",
      flags: [],
    };
  });
}
