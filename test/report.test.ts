import assert from "node:assert/strict";
import { test } from "node:test";
import { cell, renderReport } from "../src/report.ts";
import { decision, plan } from "./helpers.ts";

const decisions = [
  decision({ id: "s_fin", title: "Done work", verdict: "archive", rule: "finished", reason: "Finished long ago.", idleHours: 240 }),
  decision({ id: "s_stale", title: "Old ask", verdict: "archive", rule: "stale-owner-question", reason: "Question unanswered for 5 days.", flags: ["stale"], idleHours: 120 }),
  decision({ id: "s_ask", title: "Fresh ask", verdict: "keep", rule: "fresh-owner-question", reason: "Owner question is fresh.", idleHours: 12 }),
  decision({ id: "s_dev", title: "Other device", verdict: "keep", rule: "untrusted-device", reason: "Only the owner can open it.", flags: ["owner-attention"], idleHours: 48 }),
  decision({ id: "s_unc", title: "Pipe | and\nnewline", verdict: "unclear", rule: "review-ready", reason: "Needs a judgment.", idleHours: 36 }),
  decision({ id: "s_done", title: "Just done", verdict: "unclear", rule: "hold-cue", reason: "Mentions unpushed work.", idleHours: 6 }),
];
const nextDriver = { s_unc: "jev", s_done: null } as const;

test("cell escapes pipes, backslashes, angle brackets and newlines", () => {
  assert.equal(cell("a | b\nc\r\nd"), "a \\| b c d");
  assert.equal(cell("a\\b <x>"), "a\\\\b &lt;x>");
});

test("dry-run report: counts, would-archive, owner, unclear with driver, no ids", () => {
  const md = renderReport(plan({ decisions, nextDriver }), "md");
  assert.match(md, /Mode: dry-run \(nothing is archived\)/);
  assert.match(md, /- archive: 2\n- keep: 2\n- unclear: 2 \(next: jev 1, none 1\)/);
  assert.match(md, /## Would archive \(2\)/);
  assert.ok(md.indexOf("`s_fin`") < md.indexOf("`s_stale`"), "oldest first");
  assert.match(md, /\| Old ask \| `s_stale` \| stale-owner-question \| Question unanswered for 5 days\. \| 5\.0 \|/);
  assert.match(md, /## Waiting on the owner \(2\)/);
  const owner = md.slice(md.indexOf("## Waiting"), md.indexOf("## Unclear"));
  assert.ok(owner.includes("`s_ask`") && owner.includes("`s_dev`"));
  assert.ok(!owner.includes("`s_fin`"));
  const unclear = md.slice(md.indexOf("## Unclear"), md.indexOf("## Archived ids"));
  assert.match(unclear, /Pipe \\\| and newline \| `s_unc` \| review-ready \| Needs a judgment\. \| 1\.5 \| jev \|/);
  assert.match(unclear, /\| none \|/);
  assert.match(md, /## Archived ids\n\nNone\.\n/);
});

test("archive-mode report lists archived sessions and the ids for undo", () => {
  const p = plan({ mode: "archive", decisions, toArchive: ["s_fin"], nextDriver });
  const md = renderReport(p, "md");
  assert.match(md, /## Archived \(1\)/);
  assert.ok(!md.includes("Would archive"));
  assert.match(md, /unarchive_session`:\n\n```\ns_fin\n```/);
});

test("a table with no rows says None", () => {
  const md = renderReport(plan(), "md");
  assert.match(md, /## Would archive \(0\)\n\nNone\./);
  assert.ok(!md.includes("| --- |"));
});

test("json format is the plan pretty-printed", () => {
  const p = plan({ decisions, nextDriver });
  assert.equal(renderReport(p, "json"), JSON.stringify(p, null, 2) + "\n");
});

test("no em dash in the report", () => {
  assert.ok(!renderReport(plan({ decisions, nextDriver }), "md").includes(String.fromCharCode(0x2014)));
});

test("rendering leaves the plan as it was", () => {
  const p = plan({ decisions, nextDriver });
  const before = JSON.stringify(p);
  renderReport(p, "md");
  assert.equal(JSON.stringify(p), before);
});
