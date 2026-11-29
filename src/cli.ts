#!/usr/bin/env node
// The only module with effects: reads files, writes output, sets the exit code.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { evaluate, renderEvaluation } from "./eval.ts";
import { parseAnswers } from "./io/answers.ts";
import { defaultConfig, parseConfig } from "./io/config.ts";
import { parseLabels } from "./io/labels.ts";
import { dedupeSessions, parseSessions } from "./io/sessions.ts";
import { parseTriggers } from "./io/triggers.ts";
import { parseUntrusted } from "./io/untrusted.ts";
import { jevRequest } from "./jev.ts";
import { renderReport } from "./report.ts";
import { decide } from "./rules/index.ts";
import type { Plan } from "./types.ts";

const USAGE = `Usage:
  session-sweep plan --sessions <file>... [--triggers <file>...] [--answers <file>...]
                     [--untrusted <file>] [--config <file>] [--self <id>] [--now <iso>]
                     [--out <plan.json>]
  session-sweep jev-request --plan <plan.json> --sessions <file>... --items <items.jsonl>
  session-sweep report --plan <plan.json> [--format md|json]
  session-sweep archive-list --plan <plan.json>
  session-sweep eval --plan <plan.json> --labels <file>
`;

type Out = { readonly stdout: string; readonly stderr: string };

const strs = { type: "string", multiple: true } as const;
const str1 = { type: "string" } as const;

// `--sessions a b c` takes every file up to the next flag: rewrite it as
// `--sessions a --sessions b --sessions c`, which parseArgs reads as a list.
const MULTI = new Set(["--sessions", "--triggers", "--answers"]);
function expandMulti(args: readonly string[]): string[] {
  const out: string[] = [];
  let open: string | null = null;
  for (const a of args) {
    if (a.startsWith("--")) {
      open = MULTI.has(a) ? a : null;
      out.push(a);
    } else if (open !== null && out[out.length - 1] !== open) {
      out.push(open, a);
    } else {
      out.push(a);
    }
  }
  return out;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new Error(`cannot read ${path}`);
  }
}

function inFile<T>(path: string, parse: (text: string) => T): T {
  try {
    return parse(readText(path));
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(why.startsWith("cannot read") ? why : `${path}: ${why}`);
  }
}

// A file with no JSON value at all (zero bytes, only whitespace) is almost always a
// failed fetch. A real empty page such as {"data":[]} is not empty and stays valid.
const manyNonEmpty = <T>(paths: readonly string[] | undefined, parse: (t: string) => T[]): T[] =>
  (paths ?? []).flatMap((p) =>
    inFile(p, (t) => {
      if (t.trim() === "") throw new Error("empty file: a failed fetch?");
      return parse(t);
    }),
  );

function need(value: string | undefined, flag: string): string {
  if (value === undefined) throw new Error(`missing ${flag}`);
  return value;
}

const strList = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === "string");

// The shape a plan must have before any command uses it; the message says what is wrong.
function planProblem(plan: unknown): string | null {
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) return "not an object";
  const p = plan as Record<string, unknown>;
  if (p["mode"] !== "dry-run" && p["mode"] !== "archive") return 'mode is not "dry-run" or "archive"';
  if (!Array.isArray(p["decisions"])) return "decisions is not an array";
  const bad = p["decisions"].some(
    (d) => typeof d !== "object" || d === null || typeof (d as { id?: unknown }).id !== "string",
  );
  if (bad) return "a decision has no id";
  if (!strList(p["toArchive"])) return "toArchive is not an array of ids";
  const nd = p["nextDriver"];
  if (typeof nd !== "object" || nd === null || Array.isArray(nd)) return "nextDriver is not an object";
  return null;
}

function readPlan(path: string | undefined): Plan {
  const p = need(path, "--plan");
  const plan = inFile(p, (t): unknown => JSON.parse(t));
  const problem = planProblem(plan);
  if (problem !== null) throw new Error(`${p}: not a plan (${problem})`);
  return plan as Plan;
}

function summary(plan: Plan): string {
  const n = (v: string): number => plan.decisions.filter((d) => d.verdict === v).length;
  const unclear = plan.decisions.filter((d) => d.verdict === "unclear");
  const by = new Map<string, number>();
  for (const d of unclear) {
    const k = plan.nextDriver[d.id] ?? "none";
    by.set(k, (by.get(k) ?? 0) + 1);
  }
  const split = [...by].map(([k, c]) => `${k} ${c}`).join(", ");
  return `archive ${n("archive")}, keep ${n("keep")}, unclear ${unclear.length}${split ? ` (${split})` : ""}; ${plan.mode}`;
}

function runPlan(args: string[]): Out {
  const { values: v } = parseArgs({
    args, strict: true,
    options: { sessions: strs, triggers: strs, answers: strs, untrusted: str1,
      config: str1, self: str1, now: str1, out: str1 },
  });
  if (!v.sessions?.length) throw new Error("missing --sessions");
  const now = v.now ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(now))) throw new Error(`--now is not a date: ${now}`);
  const config = v.config === undefined ? defaultConfig : inFile(v.config, parseConfig);
  if (config.mode === "archive" && v.self === undefined) {
    throw new Error("archive mode needs --self <id> so the sweep never archives its own session");
  }
  const plan = decide(
    {
      sessions: dedupeSessions(manyNonEmpty(v.sessions, parseSessions)),
      triggers: manyNonEmpty(v.triggers, parseTriggers),
      answers: manyNonEmpty(v.answers, parseAnswers),
      untrusted: v.untrusted === undefined ? [] : inFile(v.untrusted, parseUntrusted),
      selfId: v.self ?? null,
      now: new Date(now).toISOString(),
    },
    config,
  );
  const json = JSON.stringify(plan, null, 2) + "\n";
  if (v.out === undefined) return { stdout: json, stderr: summary(plan) + "\n" };
  writeFileSync(v.out, json);
  return { stdout: "", stderr: summary(plan) + "\n" };
}

function runJevRequest(args: string[]): Out {
  const { values: v } = parseArgs({
    args, strict: true, options: { plan: str1, sessions: strs, items: str1 },
  });
  const plan = readPlan(v.plan);
  const items = need(v.items, "--items");
  if (!v.sessions?.length) throw new Error("missing --sessions");
  const req = jevRequest(plan, dedupeSessions(manyNonEmpty(v.sessions, parseSessions)));
  writeFileSync(items, req.items.map((i) => JSON.stringify(i) + "\n").join(""));
  return { stdout: JSON.stringify(req.args, null, 2) + "\n", stderr: "" };
}

function runReport(args: string[]): Out {
  const { values: v } = parseArgs({ args, strict: true, options: { plan: str1, format: str1 } });
  const format = v.format ?? "md";
  if (format !== "md" && format !== "json") throw new Error(`--format must be md or json, not ${format}`);
  return { stdout: renderReport(readPlan(v.plan), format), stderr: "" };
}

function runArchiveList(args: string[]): Out {
  const { values: v } = parseArgs({ args, strict: true, options: { plan: str1 } });
  const plan = readPlan(v.plan);
  if (plan.mode === "dry-run") return { stdout: "", stderr: "dry-run: nothing to archive\n" };
  return { stdout: plan.toArchive.map((id) => id + "\n").join(""), stderr: "" };
}

function runEval(args: string[]): Out {
  const { values: v } = parseArgs({ args, strict: true, options: { plan: str1, labels: str1 } });
  const plan = readPlan(v.plan);
  const labels = inFile(need(v.labels, "--labels"), parseLabels);
  return { stdout: renderEvaluation(evaluate(plan, labels)), stderr: "" };
}

const COMMANDS: Readonly<Record<string, (args: string[]) => Out>> = {
  plan: runPlan, "jev-request": runJevRequest, report: runReport,
  "archive-list": runArchiveList, eval: runEval,
};

function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  if (cmd === undefined || cmd === "--help" || cmd === "-h" || rest.includes("--help")) {
    if (cmd === undefined) {
      process.stderr.write("session-sweep: missing command (see --help)\n");
      return 1;
    }
    process.stdout.write(USAGE);
    return 0;
  }
  const run = COMMANDS[cmd];
  try {
    if (run === undefined) throw new Error(`unknown command ${cmd} (see --help)`);
    const out = run(expandMulti(rest));
    process.stdout.write(out.stdout);
    process.stderr.write(out.stderr);
    return 0;
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split("\n")[0];
    process.stderr.write(`session-sweep: ${msg}\n`);
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
