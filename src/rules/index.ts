import type { Config, Decision, Driver, Inputs, Plan, Session } from "../types.ts";
import { indexAnswers, nextDriverFor, settle, type AnswerIndex } from "./answers.ts";
import { applyCap, oldestFirst } from "./cap.ts";
import { classify } from "./classify.ts";
import { holdParents } from "./children.ts";
import { toDecision } from "./decision.ts";
import { compilePatterns, type Patterns } from "./patterns.ts";
import { protection } from "./protect.ts";
import { idleHoursOf, parseTime } from "./time.ts";

function judge(
  session: Session,
  inputs: Inputs,
  config: Config,
  patterns: Patterns,
  answers: AnswerIndex,
  nowMs: number,
): Decision {
  const idleHours = idleHoursOf(session, nowMs);
  const held = protection(session, {
    selfId: inputs.selfId,
    untrusted: new Set(inputs.untrusted),
    protectTags: config.protectTags,
    titlePatterns: patterns.titles,
    triggers: inputs.triggers,
  });
  const result =
    held ?? settle(session.id, answers, config.jev) ?? classify(session, idleHours, config, patterns.cues);
  return toDecision(session, idleHours, result);
}

// The rules engine: a pure function from inputs and config to a plan.
export function decide(inputs: Inputs, config: Config): Plan {
  const patterns = compilePatterns(config);
  const nowMs = parseTime(inputs.now, "now");
  const answers = indexAnswers(inputs.answers);
  const open = inputs.sessions.filter((s) => s.status !== "archived");

  const own = open.map((s) => judge(s, inputs, config, patterns, answers, nowMs));
  const held = holdParents(open, own);
  const capped = config.mode === "archive" ? applyCap(held, config.maxArchivePerRun) : held;
  // A parent archived beside a child the cap kept would leave that child orphaned.
  const decisions = config.mode === "archive" ? holdParents(open, capped) : capped;

  const toArchive =
    config.mode === "archive"
      ? decisions.filter((d) => d.verdict === "archive").toSorted(oldestFirst).map((d) => d.id)
      : [];

  const nextDriver: Record<string, Driver | null> = {};
  for (const d of decisions) {
    if (d.verdict === "unclear") nextDriver[d.id] = nextDriverFor(d.id, answers, config.drivers);
  }
  return { mode: config.mode, now: inputs.now, decisions, toArchive, nextDriver };
}
