import type { Answer, Config, Driver } from "../types.ts";
import { outcome, type Outcome } from "./decision.ts";

// Highest priority first: the owner's word beats a model's, which beats Jev's.
const PRIORITY: readonly Driver[] = ["owner", "model", "jev"];

const WHO: Readonly<Record<Driver, string>> = {
  owner: "The owner",
  model: "A model",
  jev: "Jev",
};

export type AnswerIndex = ReadonlyMap<string, readonly Answer[]>;

export function indexAnswers(answers: readonly Answer[]): AnswerIndex {
  const index = new Map<string, Answer[]>();
  for (const answer of answers) {
    const list = index.get(answer.id);
    if (list === undefined) index.set(answer.id, [answer]);
    else list.push(answer);
  }
  return index;
}

function sentence(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

function fromAnswer(answer: Answer, jev: Config["jev"]): Outcome | null {
  const who = WHO[answer.by];
  if (answer.verdict !== undefined) {
    const said = answer.reason !== undefined && answer.reason.trim() !== ""
      ? `${who} said ${answer.verdict}: ${answer.reason.trim()}`
      : `${who} said ${answer.verdict}.`;
    return outcome(answer.verdict, "answered", sentence(said), answer.by);
  }
  if (answer.by === "jev" && answer.p !== undefined) {
    const p = answer.p;
    if (p >= jev.archiveAbove) {
      return outcome(
        "archive",
        "answered",
        `Jev put the chance it is finished at ${p}, at or above the ${jev.archiveAbove} archive line.`,
        "jev",
      );
    }
    if (p <= jev.keepBelow) {
      return outcome(
        "keep",
        "answered",
        `Jev put the chance it is finished at ${p}, at or below the ${jev.keepBelow} keep line.`,
        "jev",
      );
    }
  }
  return null;
}

// The answer that settles a session, or null when none does (no answer, or only
// a Jev probability between the two lines). The latest answer of a driver counts.
export function settle(id: string, index: AnswerIndex, jev: Config["jev"]): Outcome | null {
  const list = index.get(id) ?? [];
  for (const driver of PRIORITY) {
    const latest = list.findLast((a) => a.by === driver);
    if (latest === undefined) continue;
    const result = fromAnswer(latest, jev);
    if (result !== null) return result;
  }
  return null;
}

// The first configured driver that has not answered this session yet, or null.
export function nextDriverFor(
  id: string,
  index: AnswerIndex,
  drivers: readonly Driver[],
): Driver | null {
  const list = index.get(id) ?? [];
  return drivers.find((d) => !list.some((a) => a.by === d)) ?? null;
}
