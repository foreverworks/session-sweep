import type { Config, Session } from "../types.ts";
import { outcome, type Outcome } from "./decision.ts";
import { formatIdle } from "./time.ts";

function holdCue(session: Session, cues: readonly RegExp[]): Outcome | null {
  const fields: readonly (readonly [string, string])[] = [
    ["needs-action text", session.needsAction],
    ["recent-action text", session.recentAction],
    ["status detail", session.statusDetail ?? ""],
  ];
  for (const [name, text] of fields) {
    for (const cue of cues) {
      const found = cue.exec(text);
      if (found !== null) {
        return outcome(
          "unclear",
          "hold-cue",
          `Its ${name} says "${found[0]}", so unfinished work may be waiting.`,
        );
      }
    }
  }
  return null;
}

// Rules 8 to 13, for a session no protection and no answer settled.
export function classify(
  session: Session,
  idleHours: number,
  config: Config,
  cues: readonly RegExp[],
): Outcome {
  const idle = formatIdle(idleHours);
  if (session.bucket === "blocked" || session.needsAction.trim() !== "") {
    if (idleHours > config.staleQuestionDays * 24) {
      return outcome(
        "archive",
        "stale-owner-question",
        `It has waited ${idle} for an answer, more than the ${config.staleQuestionDays} days allowed.`,
        "rules",
        ["stale"],
      );
    }
    return outcome(
      "keep",
      "fresh-owner-question",
      `It has waited ${idle} for an answer, within the ${config.staleQuestionDays} days allowed.`,
    );
  }
  if (session.bucket === "failed") {
    return outcome("unclear", "failed-turn", "Its last turn failed, which may hide a problem nobody saw.");
  }
  const cue = holdCue(session, cues);
  if (cue !== null) return cue;
  if (session.bucket === "completed") {
    if (idleHours < config.completedIdleHours) {
      return outcome(
        "keep",
        "recently-finished",
        `Finished ${idle} ago, less than the ${config.completedIdleHours} hours it is kept after finishing.`,
      );
    }
    return outcome("archive", "finished", `Finished ${idle} ago, nothing waits on anyone.`);
  }
  if (session.bucket === "review_ready") {
    return outcome("unclear", "review-ready", "It is ready for review, which covers finished and unfinished work alike.");
  }
  return outcome("unclear", "unknown-state", `Its state could not be read (bucket "${session.bucket}").`);
}
