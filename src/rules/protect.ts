import type { Session, Trigger } from "../types.ts";
import { outcome, type Outcome } from "./decision.ts";

export type ProtectContext = {
  readonly selfId: string | null;
  readonly untrusted: ReadonlySet<string>;
  readonly protectTags: readonly string[];
  readonly titlePatterns: readonly RegExp[];
  readonly triggers: readonly Trigger[];
};

// Protections 1 to 5, in order. The sixth (open-child) needs the other decisions
// and lives in children.ts. A protection is always a keep and nothing overrides it.
export function protection(session: Session, ctx: ProtectContext): Outcome | null {
  if (ctx.selfId !== null && session.id === ctx.selfId) {
    return outcome("keep", "self", "This is the session running the sweep.");
  }
  if (session.status === "running" || session.bucket === "working") {
    return outcome("keep", "running", "It is working right now.");
  }
  const tag = session.tags.find((t) => ctx.protectTags.includes(t));
  if (tag !== undefined) {
    return outcome("keep", "protected", `It carries the protected tag "${tag}".`);
  }
  if (ctx.titlePatterns.some((p) => p.test(session.title))) {
    return outcome("keep", "protected", "Its title matches a protected title pattern.");
  }
  const wake = ctx.triggers.find((t) => t.enabled && t.targetSessionId === session.id);
  if (wake !== undefined) {
    return outcome("keep", "scheduled-wake", `An enabled scheduled task (${wake.id}) will wake it.`);
  }
  if (ctx.untrusted.has(session.id)) {
    return outcome(
      "keep",
      "untrusted-device",
      "This device cannot read or archive it, so only the owner can look at it, from a trusted device.",
      "rules",
      ["owner-attention"],
    );
  }
  return null;
}
