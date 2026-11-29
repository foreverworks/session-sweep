import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decide } from "../src/rules/index.ts";
import type { Decision, Plan } from "../src/types.ts";
import { config, daysAgo, hoursAgo, inputs, session, trigger } from "./helpers.ts";

function one(plan: Plan, id: string): Decision {
  const found = plan.decisions.find((d) => d.id === id);
  assert.ok(found, `no decision for ${id}`);
  return found;
}

// A session that the classification alone would archive.
function finished(id: string, extra = {}) {
  return session({ id, bucket: "completed", turnEndedAt: daysAgo(10), ...extra });
}

describe("dropped and basic", () => {
  it("drops archived sessions and decides every other one once", () => {
    const a = session({ id: "a", status: "archived", bucket: "completed" });
    const b = finished("b");
    const plan = decide(inputs([a, b]), config());
    assert.deepEqual(plan.decisions.map((d) => d.id), ["b"]);
  });

  it("a finished session is archived with a plain reason", () => {
    const s = session({ id: "s", bucket: "completed", turnEndedAt: hoursAgo(100.8) });
    const d = one(decide(inputs([s]), config()), "s");
    assert.equal(d.verdict, "archive");
    assert.equal(d.rule, "finished");
    assert.equal(d.decidedBy, "rules");
    assert.equal(d.reason, "Finished 4.2 days ago, nothing waits on anyone.");
  });

  it("does not change its inputs", () => {
    const s = finished("s");
    const input = inputs([s]);
    const before = JSON.stringify(input);
    decide(input, config({ mode: "archive" }));
    assert.equal(JSON.stringify(input), before);
  });

  it("is the same plan for the same input", () => {
    const input = inputs([finished("a"), finished("b"), session({ id: "c" })]);
    assert.deepEqual(decide(input, config()), decide(input, config()));
  });

  it("takes time only from inputs.now", () => {
    const s = session({ id: "s", bucket: "completed", turnEndedAt: "2026-01-01T00:00:00Z" });
    const early = decide(inputs([s], { now: "2026-01-02T00:00:00Z" }), config());
    const late = decide(inputs([s], { now: "2026-01-20T00:00:00Z" }), config());
    assert.equal(one(early, "s").rule, "recently-finished");
    assert.equal(one(late, "s").rule, "finished");
  });
});

describe("protections beat a would-archive classification", () => {
  const cases: readonly (readonly [string, ReturnType<typeof finished>, Partial<Parameters<typeof inputs>[1]>, string])[] = [
    ["self", finished("s"), { selfId: "s" }, "self"],
    ["running status", finished("s", { status: "running" }), {}, "running"],
    ["working bucket", finished("s", { bucket: "working" }), {}, "running"],
    ["protected tag", finished("s", { tags: ["x", "remote-control-cli"] }), {}, "protected"],
    [
      "scheduled wake",
      finished("s"),
      { triggers: [trigger({ targetSessionId: "s" })] },
      "scheduled-wake",
    ],
    ["untrusted device", finished("s"), { untrusted: ["s"] }, "untrusted-device"],
  ];
  for (const [name, s, extra, rule] of cases) {
    it(name, () => {
      const plan = decide(inputs([s], extra), config());
      assert.equal(one(plan, "s").verdict, "keep");
      assert.equal(one(plan, "s").rule, rule);
      // Without the protection it would have been archived.
      assert.equal(one(decide(inputs([finished("s")]), config()), "s").verdict, "archive");
    });
  }

  it("a protected title pattern matches case-insensitively", () => {
    const s = finished("s", { title: "My REMOTE Control server" });
    const plan = decide(inputs([s]), config({ protectTitlePatterns: ["remote control"] }));
    assert.equal(one(plan, "s").rule, "protected");
  });

  it("a disabled trigger does not protect, a trigger on another session neither", () => {
    const s = finished("s");
    const plan = decide(
      inputs([s], {
        triggers: [
          trigger({ targetSessionId: "s", enabled: false }),
          trigger({ id: "trigger_test_0002", targetSessionId: "other" }),
        ],
      }),
      config(),
    );
    assert.equal(one(plan, "s").rule, "finished");
  });

  it("untrusted sessions carry the owner-attention flag", () => {
    const plan = decide(inputs([finished("s")], { untrusted: ["s"] }), config());
    assert.deepEqual(one(plan, "s").flags, ["owner-attention"]);
  });

  it("protections beat a driver answer too", () => {
    const plan = decide(
      inputs([finished("s", { status: "running" })], {
        answers: [{ id: "s", by: "owner", verdict: "archive" }],
      }),
      config(),
    );
    assert.equal(one(plan, "s").rule, "running");
  });

  it("protections apply in order: self first, then running, protected, wake, untrusted", () => {
    const s = finished("s", { status: "running", tags: ["remote-control-cli"] });
    const all = inputs([s], {
      selfId: "s",
      untrusted: ["s"],
      triggers: [trigger({ targetSessionId: "s" })],
    });
    assert.equal(one(decide(all, config()), "s").rule, "self");
    assert.equal(one(decide({ ...all, selfId: null }, config()), "s").rule, "running");
    const noRun = { ...all, selfId: null, sessions: [{ ...s, status: "idle" as const }] };
    assert.equal(one(decide(noRun, config()), "s").rule, "protected");
    const noTag = { ...noRun, sessions: [{ ...s, status: "idle" as const, tags: [] }] };
    assert.equal(one(decide(noTag, config()), "s").rule, "scheduled-wake");
    assert.equal(one(decide({ ...noTag, triggers: [] }, config()), "s").rule, "untrusted-device");
  });
});

describe("age", () => {
  it("is measured from turnEndedAt over updatedAt", () => {
    const s = session({
      id: "s",
      bucket: "completed",
      turnEndedAt: daysAgo(10),
      updatedAt: hoursAgo(1),
    });
    const d = one(decide(inputs([s]), config()), "s");
    assert.equal(d.rule, "finished");
    assert.ok(Math.abs(d.idleHours - 240) < 1e-9);
  });

  it("falls back to updatedAt without turnEndedAt", () => {
    const s = session({ id: "s", bucket: "completed", turnEndedAt: null, updatedAt: hoursAgo(5) });
    const d = one(decide(inputs([s]), config()), "s");
    assert.equal(d.rule, "recently-finished");
    assert.ok(Math.abs(d.idleHours - 5) < 1e-9);
  });

  it("a session from the future has zero idle hours", () => {
    const s = session({ id: "s", bucket: "completed", updatedAt: hoursAgo(-3) });
    assert.equal(one(decide(inputs([s]), config()), "s").idleHours, 0);
  });

  it("an unreadable time is an error naming the session", () => {
    const s = session({ id: "s", updatedAt: "not a time" });
    assert.throws(() => decide(inputs([s]), config()), /updatedAt of s/);
  });
});

describe("owner question", () => {
  const blocked = (id: string, idleDays: number) =>
    session({ id, bucket: "blocked", turnEndedAt: daysAgo(idleDays) });

  it("is fresh at exactly the stale limit and stale just past it", () => {
    const at = one(decide(inputs([blocked("s", 3)]), config()), "s");
    assert.equal(at.rule, "fresh-owner-question");
    assert.equal(at.verdict, "keep");
    const past = one(decide(inputs([blocked("s", 3.01)]), config()), "s");
    assert.equal(past.rule, "stale-owner-question");
    assert.equal(past.verdict, "archive");
    assert.deepEqual(past.flags, ["stale"]);
  });

  it("a non-empty needsAction is an owner question in any bucket", () => {
    const s = session({ id: "s", bucket: "completed", needsAction: "Pick one", turnEndedAt: daysAgo(1) });
    assert.equal(one(decide(inputs([s]), config()), "s").rule, "fresh-owner-question");
  });

  it("whitespace-only needsAction is not a question", () => {
    const s = session({ id: "s", bucket: "completed", needsAction: "  \n", turnEndedAt: daysAgo(10) });
    assert.equal(one(decide(inputs([s]), config()), "s").rule, "finished");
  });

  it("comes before failed-turn and hold cues", () => {
    const s = session({ id: "s", bucket: "failed", needsAction: "unpushed", turnEndedAt: daysAgo(1) });
    assert.equal(one(decide(inputs([s]), config()), "s").rule, "fresh-owner-question");
  });

  it("follows the configured stale limit", () => {
    const plan = decide(inputs([blocked("s", 2)]), config({ staleQuestionDays: 1 }));
    assert.equal(one(plan, "s").rule, "stale-owner-question");
  });
});

describe("failed turn, hold cues, completed, review-ready, unknown", () => {
  it("a failed turn is unclear", () => {
    const s = session({ id: "s", bucket: "failed", turnEndedAt: daysAgo(9) });
    const d = one(decide(inputs([s]), config()), "s");
    assert.equal(d.verdict, "unclear");
    assert.equal(d.rule, "failed-turn");
  });

  for (const field of ["needsAction", "recentAction", "statusDetail"] as const) {
    it(`a hold cue in ${field} is matched case-insensitively`, () => {
      const s = finished("s", { [field]: "Work is UNPUSHED on a branch" });
      // needsAction would make it an owner question, so check the other two as unclear
      const d = one(decide(inputs([s]), config()), "s");
      if (field === "needsAction") {
        assert.equal(d.rule, "stale-owner-question");
      } else {
        assert.equal(d.verdict, "unclear");
        assert.equal(d.rule, "hold-cue");
        assert.match(d.reason, /UNPUSHED/);
      }
    });
  }

  it("the default CI cue and a custom cue both hold a finished session", () => {
    const ci = finished("a", { statusDetail: "CI on the branch is red" });
    const custom = finished("b", { recentAction: "Waiting for Friday release" });
    const plan = decide(inputs([ci, custom]), config({ holdCues: ["friday"] }));
    assert.equal(one(plan, "a").rule, "finished");
    assert.equal(one(plan, "b").rule, "hold-cue");
    assert.equal(one(decide(inputs([ci]), config()), "a").rule, "hold-cue");
  });

  it("a hold cue does not stop a session from being running-protected", () => {
    const s = finished("s", { status: "running", recentAction: "unpushed" });
    assert.equal(one(decide(inputs([s]), config()), "s").rule, "running");
  });

  it("completed stays kept until the idle limit, then is archived", () => {
    const young = session({ id: "y", bucket: "completed", turnEndedAt: hoursAgo(71.9) });
    const at = session({ id: "t", bucket: "completed", turnEndedAt: hoursAgo(72) });
    const plan = decide(inputs([young, at]), config());
    assert.equal(one(plan, "y").rule, "recently-finished");
    assert.equal(one(plan, "y").verdict, "keep");
    assert.equal(one(plan, "t").rule, "finished");
    assert.equal(one(plan, "t").verdict, "archive");
  });

  it("review-ready is unclear", () => {
    const s = session({ id: "s", bucket: "review_ready", turnEndedAt: daysAgo(9) });
    const d = one(decide(inputs([s]), config()), "s");
    assert.equal(d.verdict, "unclear");
    assert.equal(d.rule, "review-ready");
  });

  it("an unknown bucket is unclear", () => {
    const d = one(decide(inputs([session({ id: "s", bucket: "unknown" })]), config()), "s");
    assert.equal(d.verdict, "unclear");
    assert.equal(d.rule, "unknown-state");
  });
});

describe("invalid configuration", () => {
  it("an invalid holdCues pattern is an error naming the pattern", () => {
    assert.throws(
      () => decide(inputs([finished("s")]), config({ holdCues: ["fine", "(unclosed"] })),
      /holdCues.*\(unclosed/,
    );
  });

  it("an invalid protectTitlePatterns pattern is an error naming the pattern", () => {
    assert.throws(
      () => decide(inputs([]), config({ protectTitlePatterns: ["[bad"] })),
      /protectTitlePatterns.*\[bad/,
    );
  });
});
