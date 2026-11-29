import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Plan } from "../src/types.ts";
import { fixturePath as fx } from "./helpers.ts";

const CLI = new URL("../src/cli.ts", import.meta.url).pathname;
const work = mkdtempSync(join(tmpdir(), "session-sweep-"));
after(() => rmSync(work, { recursive: true, force: true }));

function run(...args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const NOW = "2026-11-10T00:00:00Z";
const sessionFiles = [fx("sessions-page.json"), fx("session-get.json"), fx("sessions.jsonl")];

function makePlan(name: string, ...extra: string[]): { path: string; plan: Plan } {
  const path = join(work, name);
  const r = run("plan", "--sessions", ...sessionFiles, "--now", NOW, "--out", path, ...extra);
  assert.equal(r.code, 0, r.err);
  return { path, plan: JSON.parse(readFileSync(path, "utf8")) as Plan };
}

function failure(...args: string[]): string {
  const r = run(...args);
  assert.equal(r.code, 1, `expected exit 1 for ${args.join(" ")}`);
  assert.equal(r.out, "");
  assert.match(r.err, /^session-sweep: [^\n]+\n$/, "one error line");
  return r.err;
}

test("plan reads every input shape and prints the plan and a summary line", () => {
  const r = run("plan", "--sessions", ...sessionFiles, "--triggers", fx("triggers.json"),
    "--untrusted", fx("untrusted.txt"), "--now", NOW, "--self", "session_test_0003");
  assert.equal(r.code, 0, r.err);
  const plan = JSON.parse(r.out) as Plan;
  assert.equal(plan.mode, "dry-run");
  assert.equal(plan.now, "2026-11-10T00:00:00.000Z");
  assert.deepEqual(plan.decisions.map((d) => d.id).sort(), [
    "session_test_0001", "session_test_0002", "session_test_0003",
    "session_test_0005", "session_test_0006", "session_test_0007",
  ]);
  const byId = Object.fromEntries(plan.decisions.map((d) => [d.id, d]));
  assert.equal(byId["session_test_0003"]?.rule, "self");
  assert.equal(byId["session_test_0005"]?.rule, "scheduled-wake");
  assert.equal(byId["session_test_0002"]?.rule, "untrusted-device");
  assert.deepEqual(plan.toArchive, []);
  assert.match(r.err, /^archive \d+, keep \d+, unclear \d+( \(.+\))?; dry-run\n$/);
});

test("plan --out writes the file and leaves stdout empty", () => {
  const { path, plan } = makePlan("out.json");
  assert.ok(plan.decisions.length > 0);
  assert.equal(readFileSync(path, "utf8").endsWith("}\n"), true);
});

test("plan without --now stamps the current time", () => {
  const r = run("plan", "--sessions", fx("session-get.json"));
  assert.equal(r.code, 0, r.err);
  const age = Date.now() - Date.parse((JSON.parse(r.out) as Plan).now);
  assert.ok(age >= 0 && age < 60_000);
});

test("config and answers: archive mode, a Jev reply decides, archive-list prints ids", () => {
  const { path, plan } = makePlan("archive.json", "--config", fx("config.json"),
    "--answers", fx("jev-reply.json"), fx("answers.jsonl"));
  assert.equal(plan.mode, "archive");
  const d7 = plan.decisions.find((d) => d.id === "session_test_0007");
  assert.equal(d7?.decidedBy, "jev");
  assert.equal(d7?.verdict, "keep");
  assert.ok(plan.toArchive.includes("session_test_0006"));
  const list = run("archive-list", "--plan", path);
  assert.equal(list.code, 0);
  assert.equal(list.out, plan.toArchive.map((id) => id + "\n").join(""));
});

test("archive-list in dry-run prints nothing and says so on stderr", () => {
  const { path } = makePlan("dry.json");
  const r = run("archive-list", "--plan", path);
  assert.equal(r.code, 0);
  assert.equal(r.out, "");
  assert.match(r.err, /dry-run/);
});

test("jev-request writes items for sessions whose next driver is jev", () => {
  const { path, plan } = makePlan("jev.json");
  const expected = Object.keys(plan.nextDriver).filter((id) => plan.nextDriver[id] === "jev").sort();
  assert.ok(expected.includes("session_test_0005"), "the review-ready session waits on jev");
  assert.ok(expected.includes("session_test_0007"), "the failed session waits on jev");
  const items = join(work, "items.jsonl");
  const r = run("jev-request", "--plan", path, "--sessions", ...sessionFiles, "--items", items);
  assert.equal(r.code, 0, r.err);
  const lines = readFileSync(items, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.id).sort(), expected);
  const five = lines.find((l) => l.id === "session_test_0005");
  assert.deepEqual(Object.keys(five.state), [
    "title", "bucket", "idle_days", "needs_action", "recent_action", "status_detail", "goal",
  ]);
  assert.equal(five.state.bucket, "review_ready");
  assert.match(five.state.recent_action, /not yet pushed/);
  const args = JSON.parse(r.out);
  assert.deepEqual(Object.keys(args).sort(), ["list", "questions"]);
  assert.equal(args.questions.finished.type, "noul");
});

test("report prints Markdown by default and the plan with --format json", () => {
  const { path, plan } = makePlan("report.json");
  const md = run("report", "--plan", path);
  assert.equal(md.code, 0);
  assert.match(md.out, /^# Session sweep report\n/);
  assert.match(md.out, /## Would archive/);
  assert.match(md.out, /Draft \\\| the release notes second line/);
  const json = run("report", "--plan", path, "--format", "json");
  assert.deepEqual(JSON.parse(json.out), plan);
});

test("eval prints the matrix, precision and the mismatches", () => {
  const { path } = makePlan("eval.json");
  const r = run("eval", "--plan", path, "--labels", fx("labels.tsv"));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /label \\ verdict\s+archive\s+keep\s+unclear/);
  assert.match(r.out, /archive precision: /);
  assert.match(r.out, /mismatches \(\d+\):/);
});

test("--help prints usage and exits 0", () => {
  const r = run("--help");
  assert.equal(r.code, 0);
  assert.match(r.out, /^Usage:\n {2}session-sweep plan /);
  assert.equal(run("plan", "--help").code, 0);
});

test("errors are one line on stderr, exit 1, nothing on stdout", () => {
  assert.match(failure(), /missing command/);
  assert.match(failure("frobnicate"), /unknown command frobnicate/);
  assert.match(failure("plan"), /missing --sessions/);
  assert.match(failure("plan", "--sessions", fx("session-get.json"), "--bogus", "x"), /bogus/);
  assert.match(failure("plan", "--sessions", fx("session-get.json"), "--now", "yesterday"), /--now/);
  assert.match(failure("plan", "--sessions", join(work, "nope.json")), /cannot read .*nope\.json/);
  assert.match(failure("report"), /missing --plan/);
  assert.match(failure("report", "--plan", fx("session-get.json")), /not a plan/);
  assert.match(failure("report", "--plan", fx("session-get.json"), "--format", "html"), /--format/);
  assert.match(failure("eval", "--plan", fx("session-get.json")), /not a plan|missing --labels/);
});

test("a malformed input file names the file and the line", () => {
  const bad = join(work, "bad.jsonl");
  writeFileSync(bad, '{"id":"session_test_0900","updated_at":"2026-11-01T00:00:00Z"}\n{oops\n');
  assert.match(failure("plan", "--sessions", bad), /bad\.jsonl: line 2: invalid JSON/);
  const cfg = join(work, "bad-config.json");
  writeFileSync(cfg, '{"maxArchivePerRun":"many"}');
  assert.match(failure("plan", "--sessions", fx("session-get.json"), "--config", cfg),
    /bad-config\.json: config: "maxArchivePerRun"/);
});
