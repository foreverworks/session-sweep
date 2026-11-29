import assert from "node:assert/strict";
import { test } from "node:test";
import { jevRequest } from "../src/jev.ts";
import { decision, plan, session } from "./helpers.ts";

test("one item per session whose next driver is jev, with the trimmed state", () => {
  const p = plan({
    decisions: [
      decision({ id: "s1", verdict: "unclear", idleHours: 50 }),
      decision({ id: "s2", verdict: "unclear", idleHours: 10 }),
      decision({ id: "s3", verdict: "keep" }),
    ],
    nextDriver: { s1: "jev", s2: "owner" },
  });
  const sessions = [
    session({ id: "s1", title: "Alpha", bucket: "review_ready", needsAction: "n", recentAction: "r",
      statusDetail: "d", goal: { condition: "ship it", met: false }, tags: ["secret"] }),
    session({ id: "s2" }), session({ id: "s3" }),
  ];
  const req = jevRequest(p, sessions);
  assert.deepEqual(req.items, [{
    id: "s1",
    state: {
      title: "Alpha", bucket: "review_ready", idle_days: 2.1, needs_action: "n",
      recent_action: "r", status_detail: "d", goal: { condition: "ship it", met: false },
    },
  }]);
});

test("the question is the contract and no thresholds are sent", () => {
  const { args } = jevRequest(plan(), []);
  const q = args.questions["finished"] as Record<string, unknown>;
  assert.equal(q["type"], "noul");
  assert.equal(
    q["instructions"],
    "The state is the latest summary of one Claude Code agent session. Is its work finished, with nothing left that only this session would do or remember?",
  );
  assert.deepEqual(q["criteria"], {
    true: "The work was delivered, handed to another session, or tracked elsewhere (an issue, a note); anything left is optional.",
    false: "It waits for its owner's answer, approval or a code, holds unpushed work, watches a running job or a red CI run, or tracks a dated deadline nobody else tracks.",
  });
  assert.equal(args.list, "all");
  assert.deepEqual(Object.keys(args).sort(), ["list", "questions"]);
});

test("a planned session missing from the sessions is an error naming it", () => {
  const p = plan({ decisions: [decision({ id: "ghost", verdict: "unclear" })], nextDriver: { ghost: "jev" } });
  assert.throws(() => jevRequest(p, []), /ghost/);
});
