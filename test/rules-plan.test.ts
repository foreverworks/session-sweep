import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decide } from "../src/rules/index.ts";
import type { Decision, Plan, Session } from "../src/types.ts";
import { config, daysAgo, hoursAgo, inputs, session } from "./helpers.ts";

function one(plan: Plan, id: string): Decision {
  const found = plan.decisions.find((d) => d.id === id);
  assert.ok(found, `no decision for ${id}`);
  return found;
}

const finished = (id: string, idleDays: number, extra: Partial<Session> = {}) =>
  session({ id, bucket: "completed", turnEndedAt: daysAgo(idleDays), ...extra });

describe("open-child fixed point", () => {
  it("a parent whose only child is archived this run is judged on its own", () => {
    const child = finished("child", 10, { parentId: "parent" });
    const parent = finished("parent", 12);
    const plan = decide(inputs([parent, child]), config());
    assert.equal(one(plan, "child").verdict, "archive");
    assert.equal(one(plan, "parent").verdict, "archive");
    assert.equal(one(plan, "parent").rule, "finished");
  });

  it("a parent of a kept child is kept", () => {
    const child = finished("child", 1, { parentId: "parent" });
    const parent = finished("parent", 12);
    const plan = decide(inputs([parent, child]), config());
    assert.equal(one(plan, "child").rule, "recently-finished");
    assert.equal(one(plan, "parent").verdict, "keep");
    assert.equal(one(plan, "parent").rule, "open-child");
    assert.match(one(plan, "parent").reason, /child/);
  });

  it("a parent of an unclear child is kept", () => {
    const child = session({ id: "child", parentId: "parent" });
    const plan = decide(inputs([finished("parent", 12), child]), config());
    assert.equal(one(plan, "parent").rule, "open-child");
  });

  it("holds parents that would not be archived anyway, by protection order", () => {
    const child = finished("child", 1, { parentId: "parent" });
    const parent = session({ id: "parent", bucket: "review_ready" });
    assert.equal(one(decide(inputs([parent, child]), config()), "parent").rule, "open-child");
  });

  it("a parent with one archived and one kept child is kept", () => {
    const old = finished("old", 10, { parentId: "parent" });
    const young = finished("young", 1, { parentId: "parent" });
    const plan = decide(inputs([finished("parent", 12), old, young]), config());
    assert.equal(one(plan, "parent").rule, "open-child");
    assert.equal(one(plan, "old").verdict, "archive");
  });

  it("a three-level chain resolves from the leaves up, in any input order", () => {
    const leaf = (idle: number) => finished("leaf", idle, { parentId: "mid" });
    const mid = finished("mid", 11, { parentId: "root" });
    const root = finished("root", 12);

    const allOld = decide(inputs([root, mid, leaf(10)]), config());
    assert.deepEqual(allOld.decisions.map((d) => d.verdict), ["archive", "archive", "archive"]);

    const freshLeaf = [root, mid, leaf(1)];
    for (const order of [freshLeaf, [...freshLeaf].reverse()]) {
      const plan = decide(inputs(order), config());
      assert.equal(one(plan, "leaf").verdict, "keep");
      assert.equal(one(plan, "mid").rule, "open-child");
      assert.equal(one(plan, "root").rule, "open-child");
    }
  });

  it("an archived child no longer counts as open", () => {
    const gone = finished("gone", 1, { parentId: "parent", status: "archived" });
    const plan = decide(inputs([finished("parent", 12), gone]), config());
    assert.equal(one(plan, "parent").rule, "finished");
  });

  it("a protected child holds its parent", () => {
    const child = finished("child", 10, { parentId: "parent", tags: ["remote-control-cli"] });
    const plan = decide(inputs([finished("parent", 12), child]), config());
    assert.equal(one(plan, "parent").rule, "open-child");
    assert.equal(one(plan, "child").rule, "protected");
  });

  it("a protected parent keeps its own protection rule", () => {
    const child = finished("child", 1, { parentId: "parent" });
    const parent = finished("parent", 12, { tags: ["remote-control-cli"] });
    assert.equal(one(decide(inputs([parent, child]), config()), "parent").rule, "protected");
  });

  it("a session naming itself or a missing parent is not held", () => {
    const loop = finished("loop", 10, { parentId: "loop" });
    const orphan = finished("orphan", 10, { parentId: "nowhere" });
    const plan = decide(inputs([loop, orphan]), config());
    assert.equal(one(plan, "loop").verdict, "archive");
    assert.equal(one(plan, "orphan").verdict, "archive");
  });

  it("a cycle of finished sessions terminates", () => {
    const a = finished("a", 10, { parentId: "b" });
    const b = finished("b", 10, { parentId: "a" });
    const plan = decide(inputs([a, b]), config());
    assert.deepEqual(plan.decisions.map((d) => d.verdict), ["archive", "archive"]);
  });
});

describe("dry-run and archive modes", () => {
  const many = () => [finished("a", 10), finished("b", 20), finished("c", 30), session({ id: "u" })];

  it("dry-run leaves toArchive empty and decisions as they are", () => {
    const plan = decide(inputs(many()), config({ mode: "dry-run", maxArchivePerRun: 1 }));
    assert.deepEqual(plan.toArchive, []);
    assert.equal(plan.mode, "dry-run");
    assert.deepEqual(
      plan.decisions.filter((d) => d.verdict === "archive").map((d) => d.id),
      ["a", "b", "c"],
    );
    assert.ok(plan.decisions.every((d) => d.rule !== "over-cap"));
  });

  it("archive mode lists every archive decision, oldest first", () => {
    const plan = decide(inputs(many()), config({ mode: "archive" }));
    assert.deepEqual(plan.toArchive, ["c", "b", "a"]);
  });

  it("caps at maxArchivePerRun, oldest first, and keeps the rest as over-cap", () => {
    const plan = decide(inputs(many()), config({ mode: "archive", maxArchivePerRun: 2 }));
    assert.deepEqual(plan.toArchive, ["c", "b"]);
    const a = one(plan, "a");
    assert.equal(a.verdict, "keep");
    assert.equal(a.rule, "over-cap");
    assert.equal(a.decidedBy, "rules");
    assert.match(a.reason, /at most 2/);
    assert.equal(one(plan, "b").verdict, "archive");
  });

  it("a cap of zero archives nothing", () => {
    const plan = decide(inputs(many()), config({ mode: "archive", maxArchivePerRun: 0 }));
    assert.deepEqual(plan.toArchive, []);
    assert.equal(one(plan, "c").rule, "over-cap");
  });

  it("equal ages are cut by id, so input order does not matter", () => {
    const x = [finished("y", 10), finished("x", 10), finished("z", 10)];
    const cfg = config({ mode: "archive", maxArchivePerRun: 1 });
    assert.deepEqual(decide(inputs(x), cfg).toArchive, ["x"]);
    assert.deepEqual(decide(inputs([...x].reverse()), cfg).toArchive, ["x"]);
  });

  it("the cap counts stale owner questions and driver archives as well", () => {
    const stale = session({ id: "stale", bucket: "blocked", turnEndedAt: daysAgo(40) });
    const driven = session({ id: "driven", bucket: "review_ready", turnEndedAt: hoursAgo(5) });
    const plan = decide(
      inputs([stale, driven, finished("a", 10)], {
        answers: [{ id: "driven", by: "owner", verdict: "archive" }],
      }),
      config({ mode: "archive", maxArchivePerRun: 2 }),
    );
    assert.deepEqual(plan.toArchive, ["stale", "a"]);
    assert.equal(one(plan, "driven").rule, "over-cap");
  });

  it("a parent is not archived beside a child the cap kept", () => {
    const child = finished("child", 10, { parentId: "parent" });
    const parent = finished("parent", 30);
    const plan = decide(inputs([parent, child]), config({ mode: "archive", maxArchivePerRun: 1 }));
    // Oldest first picks the parent, the child is cut; the parent must then stay.
    assert.deepEqual(plan.toArchive, []);
    assert.equal(one(plan, "child").rule, "over-cap");
    assert.equal(one(plan, "parent").rule, "open-child");
  });

  it("reports mode and now in the plan", () => {
    const plan = decide(inputs([]), config({ mode: "archive" }));
    assert.equal(plan.mode, "archive");
    assert.equal(plan.now, "2026-01-15T12:00:00Z");
    assert.deepEqual(plan.decisions, []);
  });
});
