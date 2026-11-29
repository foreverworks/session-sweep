import { readFileSync } from "node:fs";
import type { Answer, Config, Decision, Inputs, Plan, Session, Trigger } from "../src/types.ts";

export const NOW = "2026-01-15T12:00:00Z";

const HOUR_MS = 3_600_000;

// An ISO time `hours` before NOW.
export function hoursAgo(hours: number): string {
  return new Date(Date.parse(NOW) - hours * HOUR_MS).toISOString();
}

export function daysAgo(days: number): string {
  return hoursAgo(days * 24);
}

let counter = 0;

// A session with neutral defaults: idle, unknown bucket, no tags, no text, updated an hour ago.
export function session(overrides: Partial<Session> = {}): Session {
  counter += 1;
  const id = overrides.id ?? `session_test_${String(counter).padStart(4, "0")}`;
  return {
    id,
    title: `Test session ${id}`,
    status: "idle",
    bucket: "unknown",
    createdAt: daysAgo(30),
    updatedAt: hoursAgo(1),
    turnEndedAt: null,
    parentId: null,
    tags: [],
    environmentKind: null,
    origin: null,
    connection: null,
    needsAction: "",
    recentAction: "",
    statusCategory: null,
    statusDetail: null,
    goal: null,
    ...overrides,
  };
}

// The documented defaults, in archive-less dry-run mode unless overridden.
export function config(overrides: Partial<Config> = {}): Config {
  return {
    mode: "dry-run",
    staleQuestionDays: 3,
    completedIdleHours: 72,
    protectTags: ["remote-control-cli"],
    protectTitlePatterns: [],
    holdCues: [
      "\\bunpushed\\b",
      "\\bnot (yet )?pushed\\b",
      "\\buncommitted\\b",
      "\\bCI\\b[^.]*\\b(red|fail(s|ed|ing)?)\\b",
      "\\bdeadline\\b",
      "\\bdue (on|by)\\b",
    ],
    drivers: ["jev", "model", "owner"],
    jev: { archiveAbove: 0.85, keepBelow: 0.15 },
    maxArchivePerRun: 60,
    ...overrides,
  };
}

export function trigger(overrides: Partial<Trigger> = {}): Trigger {
  return {
    id: "trigger_test_0001",
    name: "Test task",
    enabled: true,
    targetSessionId: null,
    nextRunAt: null,
    ...overrides,
  };
}

export function inputs(
  sessions: readonly Session[],
  overrides: Partial<Inputs> = {},
): Inputs {
  return {
    sessions,
    triggers: [],
    answers: [],
    untrusted: [],
    selfId: null,
    now: NOW,
    ...overrides,
  };
}

export function answer(overrides: Partial<Answer> & Pick<Answer, "id" | "by">): Answer {
  return overrides;
}

export function decision(overrides: Partial<Decision> = {}): Decision {
  return {
    id: "session_test_0001",
    title: "A session",
    verdict: "keep",
    rule: "recently-finished",
    reason: "Finished recently.",
    decidedBy: "rules",
    flags: [],
    idleHours: 24,
    ...overrides,
  };
}

export function plan(overrides: Partial<Plan> = {}): Plan {
  return {
    mode: "dry-run",
    now: NOW,
    decisions: [],
    toArchive: [],
    nextDriver: {},
    ...overrides,
  };
}

export const fixturePath = (name: string): string =>
  new URL(`./fixtures/${name}`, import.meta.url).pathname;

export const fixture = (name: string): string => readFileSync(fixturePath(name), "utf8");
