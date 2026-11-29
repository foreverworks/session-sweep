import type { Plan, Session } from "./types.ts";

export type JevItem = { readonly id: string; readonly state: Readonly<Record<string, unknown>> };

export type JevRequest = {
  readonly items: readonly JevItem[];
  readonly args: {
    readonly questions: Readonly<Record<string, unknown>>;
    readonly list: "all";
  };
};

export const questions = {
  finished: {
    type: "noul",
    instructions:
      "The state is the latest summary of one Claude Code agent session. " +
      "Is its work finished, with nothing left that only this session would do or remember?",
    criteria: {
      true:
        "The work was delivered, handed to another session, or tracked elsewhere " +
        "(an issue, a note); anything left is optional.",
      false:
        "It waits for its owner's answer, approval or a code, holds unpushed work, " +
        "watches a running job or a red CI run, or tracks a dated deadline nobody else tracks.",
    },
  },
} as const;

// One item per unclear session whose next driver is jev, plus the rest of the
// ask_batch arguments. The state holds only what the question needs.
export function jevRequest(plan: Plan, sessions: readonly Session[]): JevRequest {
  const byId = new Map(sessions.map((s) => [s.id, s] as const));
  const items = plan.decisions
    .filter((d) => plan.nextDriver[d.id] === "jev")
    .map((d): JevItem => {
      const s = byId.get(d.id);
      if (s === undefined) throw new Error(`session ${d.id} is in the plan but not in --sessions`);
      return {
        id: d.id,
        state: {
          title: s.title,
          bucket: s.bucket,
          idle_days: Math.round((d.idleHours / 24) * 10) / 10,
          needs_action: s.needsAction,
          recent_action: s.recentAction,
          status_detail: s.statusDetail,
          goal: s.goal,
        },
      };
    });
  // No thresholds are sent: the plan applies the config's own to Jev's probabilities.
  return { items, args: { questions, list: "all" } };
}
