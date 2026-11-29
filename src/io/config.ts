import type { Config, Driver, Mode } from "../types.ts";
import { isObj } from "./json.ts";

export const defaultConfig: Config = {
  mode: "dry-run",
  staleQuestionDays: 3,
  completedIdleHours: 72,
  protectTags: ["remote-control-cli"],
  protectTitlePatterns: [],
  holdCues: [
    "\\bunpushed\\b", "\\bnot (yet )?pushed\\b", "\\buncommitted\\b",
    "\\bCI\\b[^.]*\\b(red|fail(s|ed|ing)?)\\b", "\\bdeadline\\b", "\\bdue (on|by)\\b",
  ],
  drivers: ["jev", "model", "owner"],
  jev: { archiveAbove: 0.85, keepBelow: 0.15 },
  maxArchivePerRun: 60,
};

const MODES: readonly Mode[] = ["dry-run", "archive"];
const DRIVERS: readonly Driver[] = ["jev", "model", "owner"];

function fail(key: string, want: string): never {
  throw new Error(`config: "${key}" must be ${want}`);
}

function num(key: string, v: unknown, min: number, max: number, integer = false): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
    fail(key, `${integer ? "an integer" : "a number"} from ${min} to ${max === Infinity ? "any" : max}`);
  }
  return v;
}

function patterns(key: string, v: unknown): string[] {
  if (!Array.isArray(v)) return fail(key, "an array of regular expressions");
  return v.map((p, i) => {
    if (typeof p !== "string") return fail(`${key}[${i}]`, "a string");
    try {
      new RegExp(p, "i");
    } catch {
      fail(`${key}[${i}]`, "a valid regular expression");
    }
    return p;
  });
}

function jevOf(v: unknown): Config["jev"] {
  if (!isObj(v)) return fail("jev", "an object");
  for (const k of Object.keys(v)) {
    if (k !== "archiveAbove" && k !== "keepBelow") throw new Error(`config: unknown key "jev.${k}"`);
  }
  const archiveAbove = v["archiveAbove"] === undefined
    ? defaultConfig.jev.archiveAbove : num("jev.archiveAbove", v["archiveAbove"], 0, 1);
  const keepBelow = v["keepBelow"] === undefined
    ? defaultConfig.jev.keepBelow : num("jev.keepBelow", v["keepBelow"], 0, 1);
  if (keepBelow >= archiveAbove) fail("jev.keepBelow", "below jev.archiveAbove");
  return { archiveAbove, keepBelow };
}

// A JSON object holding any subset of the config keys, merged over the defaults.
export function parseConfig(text: string): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`config: invalid JSON (${e instanceof Error ? e.message : String(e)})`);
  }
  if (!isObj(raw)) throw new Error("config: expected a JSON object");
  const known = Object.keys(defaultConfig);
  for (const k of Object.keys(raw)) {
    if (!known.includes(k)) throw new Error(`config: unknown key "${k}"`);
  }
  const has = (k: string): boolean => raw[k] !== undefined;
  const d = defaultConfig;
  const mode = MODES.find((m) => m === raw["mode"]);
  if (has("mode") && mode === undefined) fail("mode", 'one of "dry-run", "archive"');
  const drivers = raw["drivers"];
  if (has("drivers") && (!Array.isArray(drivers) || !drivers.every((x) => DRIVERS.some((dr) => dr === x)))) {
    fail("drivers", 'an array of "jev", "model" or "owner"');
  }
  return {
    mode: mode ?? d.mode,
    staleQuestionDays: has("staleQuestionDays") ? num("staleQuestionDays", raw["staleQuestionDays"], 0, Infinity) : d.staleQuestionDays,
    completedIdleHours: has("completedIdleHours") ? num("completedIdleHours", raw["completedIdleHours"], 0, Infinity) : d.completedIdleHours,
    protectTags: has("protectTags") ? tagList(raw["protectTags"]) : d.protectTags,
    protectTitlePatterns: has("protectTitlePatterns") ? patterns("protectTitlePatterns", raw["protectTitlePatterns"]) : d.protectTitlePatterns,
    holdCues: has("holdCues") ? patterns("holdCues", raw["holdCues"]) : d.holdCues,
    drivers: has("drivers") ? (drivers as Driver[]) : d.drivers,
    jev: has("jev") ? jevOf(raw["jev"]) : d.jev,
    maxArchivePerRun: has("maxArchivePerRun") ? num("maxArchivePerRun", raw["maxArchivePerRun"], 0, Infinity, true) : d.maxArchivePerRun,
  };
}

function tagList(v: unknown): string[] {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
    return fail("protectTags", "an array of strings");
  }
  return v;
}
