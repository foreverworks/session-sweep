import type { Answer, Driver, Verdict } from "../types.ts";
import { isObj, parseLines, str } from "./json.ts";

const DRIVERS: readonly Driver[] = ["jev", "model", "owner"];
const VERDICTS: readonly Verdict[] = ["archive", "keep", "unclear"];

function fromJevResults(line: number, results: readonly unknown[]): Answer[] {
  const out: Answer[] = [];
  for (const r of results) {
    const id = isObj(r) ? str(r["id"]) : null;
    if (!isObj(r) || id === null) {
      throw new Error(`line ${line}: a Jev result has no id`);
    }
    const answers = isObj(r["answers"]) ? r["answers"] : {};
    // With thresholds the answer is {noul, certainty, verdict}; without, a bare number.
    const finished = answers["finished"];
    const p = isObj(finished) ? finished["noul"] : finished;
    if (p === undefined) continue; // a row Jev failed on: no answer
    if (typeof p !== "number" || p < 0 || p > 1) {
      throw new Error(`line ${line}: Jev answer for ${id} is not a probability`);
    }
    out.push({ id, by: "jev", p });
  }
  return out;
}

function fromAnswerLine(line: number, v: unknown): Answer {
  if (!isObj(v)) throw new Error(`line ${line}: expected an answer object`);
  const id = str(v["id"]);
  if (id === null || id === "") throw new Error(`line ${line}: answer has no id`);
  const by = DRIVERS.find((d) => d === v["by"]);
  if (by === undefined) throw new Error(`line ${line}: answer "by" must be jev, model or owner`);
  const verdict = VERDICTS.find((x) => x === v["verdict"]);
  if (v["verdict"] !== undefined && verdict === undefined) {
    throw new Error(`line ${line}: answer verdict must be archive, keep or unclear`);
  }
  const p = v["p"];
  if (p !== undefined && (typeof p !== "number" || p < 0 || p > 1)) {
    throw new Error(`line ${line}: answer p must be a number from 0 to 1`);
  }
  if (verdict === undefined && p === undefined) {
    throw new Error(`line ${line}: answer needs a verdict or a p`);
  }
  const reason = str(v["reason"]);
  return {
    id,
    by,
    ...(verdict !== undefined ? { verdict } : {}),
    ...(typeof p === "number" ? { p } : {}),
    ...(reason !== null ? { reason } : {}),
  };
}

// JSONL Answer lines, or a Jev ask_batch reply read as by "jev" with p from noul.
// Other top-level keys of a reply (usage, summary, thresholds...) are ignored.
export function parseAnswers(text: string): Answer[] {
  const out: Answer[] = [];
  for (const { line, value } of parseLines(text)) {
    if (isObj(value) && Array.isArray(value["results"])) {
      out.push(...fromJevResults(line, value["results"]));
    } else if (Array.isArray(value)) {
      value.forEach((v) => out.push(fromAnswerLine(line, v)));
    } else {
      out.push(fromAnswerLine(line, value));
    }
  }
  return out;
}
