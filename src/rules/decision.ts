import type { DecidedBy, Decision, Flag, RuleId, Session, Verdict } from "../types.ts";

export type Outcome = {
  readonly verdict: Verdict;
  readonly rule: RuleId;
  readonly reason: string;
  readonly decidedBy: DecidedBy;
  readonly flags: readonly Flag[];
};

export function outcome(
  verdict: Verdict,
  rule: RuleId,
  reason: string,
  decidedBy: DecidedBy = "rules",
  flags: readonly Flag[] = [],
): Outcome {
  return { verdict, rule, reason, decidedBy, flags };
}

export function toDecision(session: Session, idleHours: number, o: Outcome): Decision {
  return {
    id: session.id,
    title: session.title,
    verdict: o.verdict,
    rule: o.rule,
    reason: o.reason,
    decidedBy: o.decidedBy,
    flags: o.flags,
    idleHours,
  };
}
