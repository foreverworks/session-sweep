import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, renderEvaluation } from "../src/eval.ts";
import type { Label } from "../src/io/labels.ts";
import { decision, plan } from "./helpers.ts";

const d = (id: string, verdict: "archive" | "keep" | "unclear") =>
  decision({ id, verdict, title: `T ${id}`, rule: verdict === "archive" ? "finished" : "review-ready", reason: `why ${id}` });

const p = plan({
  decisions: [
    d("a1", "archive"), d("a2", "archive"), d("a3", "keep"), d("a4", "unclear"),
    d("k1", "keep"), d("k2", "archive"), d("k3", "unclear"), d("extra", "archive"),
  ],
});
const labels: Label[] = [
  { id: "a1", verdict: "archive" }, { id: "a2", verdict: "archive" },
  { id: "a3", verdict: "archive" }, { id: "a4", verdict: "archive" },
  { id: "k1", verdict: "keep" }, { id: "k2", verdict: "keep" }, { id: "k3", verdict: "keep" },
  { id: "gone", verdict: "keep" },
];

test("confusion matrix, precision and recall", () => {
  const e = evaluate(p, labels);
  assert.deepEqual(e.matrix.archive, { archive: 2, keep: 1, unclear: 1 });
  assert.deepEqual(e.matrix.keep, { archive: 1, keep: 1, unclear: 1 });
  assert.equal(e.precision, 2 / 3);
  assert.equal(e.recall, 2 / 4);
  assert.deepEqual(e.missing, ["gone"]);
});

test("mismatches carry id, rule and reason, costly ones first", () => {
  const e = evaluate(p, labels);
  assert.deepEqual(e.mismatches.map((m) => m.id), ["k2", "a3", "a4", "k3"]);
  assert.deepEqual(e.mismatches[0], {
    id: "k2", title: "T k2", label: "keep", verdict: "archive", rule: "finished", reason: "why k2",
  });
});

test("precision and recall are null when nothing was archived or labelled archive", () => {
  const e = evaluate(plan({ decisions: [d("x", "keep")] }), [{ id: "x", verdict: "keep" }]);
  assert.equal(e.precision, null);
  assert.equal(e.recall, null);
  assert.match(renderEvaluation(e), /archive precision: n\/a/);
});

test("text renderer shows the matrix, the percentages and the mismatches", () => {
  const text = renderEvaluation(evaluate(p, labels));
  assert.match(text, /label \\ verdict\s+archive\s+keep\s+unclear/);
  assert.match(text, /archive\s+2\s+1\s+1/);
  assert.match(text, /archive precision: 66\.7%/);
  assert.match(text, /archive recall: 50\.0%/);
  assert.match(text, /labelled but not in the plan: gone/);
  assert.match(text, /mismatches \(4\):/);
  assert.match(text, /k2\tlabel keep\tverdict archive\tfinished\twhy k2/);
});
