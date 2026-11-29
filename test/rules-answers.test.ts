import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decide } from "../src/rules/index.ts";
import type { Answer, Decision, Plan } from "../src/types.ts";
import { config, daysAgo, inputs, session } from "./helpers.ts";

function one(plan: Plan, id: string): Decision {
  const found = plan.decisions.find((d) => d.id === id);
  assert.ok(found, `no decision for ${id}`);
  return found;
}

// A review-ready session: unclear on its own, so any change comes from an answer.
const open = () => session({ id: "s", bucket: "review_ready", turnEndedAt: daysAgo(5) });

function withAnswers(answers: readonly Answer[]): Plan {
  return decide(inputs([open()], { answers }), config());
}

describe("Jev thresholds", () => {
  it("archives at the archive line and above", () => {
    for (const p of [0.85, 0.9, 1]) {
      const d = one(withAnswers([{ id: "s", by: "jev", p }]), "s");
      assert.equal(d.verdict, "archive", `p=${p}`);
      assert.equal(d.rule, "answered");
      assert.equal(d.decidedBy, "jev");
    }
  });

  it("keeps at the keep line and below", () => {
    for (const p of [0.15, 0.1, 0]) {
      const d = one(withAnswers([{ id: "s", by: "jev", p }]), "s");
      assert.equal(d.verdict, "keep", `p=${p}`);
      assert.equal(d.rule, "answered");
      assert.equal(d.decidedBy, "jev");
    }
  });

  it("between the lines leaves the classification to decide", () => {
    const plan = withAnswers([{ id: "s", by: "jev", p: 0.5 }]);
    const d = one(plan, "s");
    assert.equal(d.verdict, "unclear");
    assert.equal(d.rule, "review-ready");
    assert.equal(d.decidedBy, "rules");
  });

  it("between the lines falls through to a finished classification", () => {
    const s = session({ id: "s", bucket: "completed", turnEndedAt: daysAgo(10) });
    const plan = decide(inputs([s], { answers: [{ id: "s", by: "jev", p: 0.5 }] }), config());
    assert.equal(one(plan, "s").rule, "finished");
  });

  it("follows the configured lines", () => {
    const plan = decide(
      inputs([open()], { answers: [{ id: "s", by: "jev", p: 0.6 }] }),
      config({ jev: { archiveAbove: 0.6, keepBelow: 0.2 } }),
    );
    assert.equal(one(plan, "s").verdict, "archive");
  });

  it("the reason names the number and the line", () => {
    const d = one(withAnswers([{ id: "s", by: "jev", p: 0.97 }]), "s");
    assert.equal(d.reason, "Jev put the chance it is finished at 0.97, at or above the 0.85 archive line.");
  });
});

describe("driver order", () => {
  it("an owner answer beats a model answer beats Jev", () => {
    const answers: Answer[] = [
      { id: "s", by: "jev", p: 0.99 },
      { id: "s", by: "model", verdict: "keep" },
      { id: "s", by: "owner", verdict: "unclear" },
    ];
    assert.equal(one(withAnswers(answers), "s").decidedBy, "owner");
    assert.equal(one(withAnswers(answers.slice(0, 2)), "s").decidedBy, "model");
    assert.equal(one(withAnswers(answers.slice(0, 2)), "s").verdict, "keep");
    assert.equal(one(withAnswers(answers.slice(0, 1)), "s").decidedBy, "jev");
  });

  it("does not depend on the order of the answers", () => {
    const a: Answer = { id: "s", by: "owner", verdict: "archive" };
    const b: Answer = { id: "s", by: "model", verdict: "keep" };
    assert.deepEqual(withAnswers([a, b]), withAnswers([b, a]));
  });

  it("the latest answer of one driver counts", () => {
    const plan = withAnswers([
      { id: "s", by: "model", verdict: "keep" },
      { id: "s", by: "model", verdict: "archive" },
    ]);
    assert.equal(one(plan, "s").verdict, "archive");
  });

  it("an owner or model verdict is taken as given, with its reason", () => {
    const d = one(withAnswers([{ id: "s", by: "owner", verdict: "archive", reason: "Done and merged" }]), "s");
    assert.equal(d.verdict, "archive");
    assert.equal(d.reason, "The owner said archive: Done and merged.");
  });

  it("a driver answer for another session is ignored", () => {
    const plan = withAnswers([{ id: "other", by: "owner", verdict: "archive" }]);
    assert.equal(one(plan, "s").rule, "review-ready");
  });

  it("a Jev answer between the lines still lets a model answer below it count", () => {
    const plan = withAnswers([
      { id: "s", by: "jev", p: 0.5 },
      { id: "s", by: "model", verdict: "archive" },
    ]);
    assert.equal(one(plan, "s").decidedBy, "model");
  });

  it("an answer beats the classification, even a stale owner question's keep", () => {
    const s = session({ id: "s", bucket: "blocked", turnEndedAt: daysAgo(1) });
    const plan = decide(inputs([s], { answers: [{ id: "s", by: "owner", verdict: "archive" }] }), config());
    assert.equal(one(plan, "s").rule, "answered");
  });
});

describe("nextDriver", () => {
  const next = (answers: readonly Answer[], drivers = config().drivers) =>
    decide(inputs([open()], { answers }), config({ drivers })).nextDriver["s"];

  it("is the first configured driver with no answer yet", () => {
    assert.equal(next([]), "jev");
  });

  it("moves past drivers that answered, even when they left it unclear", () => {
    assert.equal(next([{ id: "s", by: "jev", p: 0.5 }]), "model");
    assert.equal(
      next([
        { id: "s", by: "jev", p: 0.5 },
        { id: "s", by: "model", verdict: "unclear" },
      ]),
      "owner",
    );
  });

  it("follows the configured order and skips the ones not configured", () => {
    assert.equal(next([], ["owner", "jev"]), "owner");
    assert.equal(next([{ id: "s", by: "owner", verdict: "unclear" }], ["owner", "jev"]), "jev");
  });

  it("is null once every driver has answered", () => {
    assert.equal(
      next([
        { id: "s", by: "jev", p: 0.5 },
        { id: "s", by: "model", verdict: "unclear" },
        { id: "s", by: "owner", verdict: "unclear" },
      ]),
      null,
    );
  });

  it("is null with no drivers configured", () => {
    assert.equal(next([], []), null);
  });

  it("has an entry for unclear decisions only", () => {
    const decided = session({ id: "d", bucket: "completed", turnEndedAt: daysAgo(10) });
    const plan = decide(inputs([open(), decided]), config());
    assert.deepEqual(Object.keys(plan.nextDriver), ["s"]);
  });
});
