import assert from "node:assert/strict";
import { test } from "node:test";
import { dedupeSessions, parseSessions } from "../src/io/sessions.ts";
import { fixture, session } from "./helpers.ts";

test("list_sessions page under ccr: maps enums, summary, turn end and goal", () => {
  const all = parseSessions(fixture("sessions-page.json"));
  assert.equal(all.length, 4);
  const [a, b, c, d] = all;
  assert.equal(a?.status, "idle");
  assert.equal(a?.bucket, "completed");
  assert.equal(a?.turnEndedAt, "2026-11-02T09:00:00.000Z");
  assert.equal(a?.recentAction, "Merged the parser fix and closed the issue.");
  assert.equal(a?.statusCategory, "done");
  assert.deepEqual(a?.goal, { condition: "All parser tests pass", met: true });
  assert.equal(a?.createdAt, "2026-11-01T08:00:00.000Z");
  assert.equal(b?.parentId, "session_test_0001");
  assert.equal(b?.bucket, "blocked");
  assert.equal(b?.needsAction, "Which version number should the notes use?");
  assert.equal(b?.statusDetail, null);
  assert.deepEqual(b?.tags, ["docs"]);
  assert.equal(b?.environmentKind, "byoc");
  assert.equal(b?.connection, "connected");
  assert.equal(c?.status, "running");
  assert.equal(c?.bucket, "working");
  assert.equal(c?.turnEndedAt, null);
  assert.equal(c?.needsAction, "");
  assert.equal(d?.status, "archived");
});

test("a bare data page, a get_session result, a bare row and an array all read", () => {
  const row = { id: "session_test_0100", title: "T", updated_at: "2026-11-01T00:00:00Z" };
  assert.equal(parseSessions(JSON.stringify({ data: [row] })).length, 1);
  assert.equal(parseSessions(JSON.stringify({ ccr: row })).length, 1);
  assert.equal(parseSessions(JSON.stringify(row)).length, 1);
  assert.equal(parseSessions(JSON.stringify([row, { ...row, id: "session_test_0101" }])).length, 2);
  const one = parseSessions(fixture("session-get.json"));
  assert.equal(one[0]?.bucket, "review_ready");
  assert.equal(one[0]?.statusDetail, "Waiting for a look");
});

test("snapshot lines in camelCase and snake_case, deduped by later updatedAt", () => {
  const all = parseSessions(fixture("sessions.jsonl"));
  assert.deepEqual(all.map((s) => s.id), [
    "session_test_0006", "session_test_0007", "session_test_0001",
  ]);
  assert.equal(all[0]?.turnEndedAt, "2026-11-06T08:55:00.000Z");
  assert.equal(all[0]?.recentAction, "Wrote the summary.");
  assert.equal(all[1]?.bucket, "failed");
  assert.equal(all[1]?.needsAction, "");
  assert.equal(all[1]?.statusDetail, "Red build");
});

test("the same id keeps the later updatedAt, whatever the order", () => {
  const page = JSON.stringify({ data: JSON.parse(fixture("sessions-page.json")).ccr.data });
  const lines = fixture("sessions.jsonl");
  for (const text of [page + "\n" + lines, lines + "\n" + page]) {
    const merged = parseSessions(text);
    assert.equal(merged.filter((s) => s.id === "session_test_0001").length, 1);
    const kept = merged.find((s) => s.id === "session_test_0001");
    assert.equal(kept?.updatedAt, "2026-11-02T09:30:00.000Z");
  }
});

test("unknown enum values map to other and unknown, never throw", () => {
  const [s] = parseSessions(JSON.stringify({
    id: "session_test_0200", title: "x", updated_at: "2026-11-01T00:00:00Z",
    session_status: "SESSION_STATUS_SNOOZED", status_bucket: "SESSION_STATUS_BUCKET_NEW",
  }));
  assert.equal(s?.status, "other");
  assert.equal(s?.bucket, "unknown");
  const [t] = parseSessions(JSON.stringify({ id: "session_test_0201", updated_at: "2026-11-01T00:00:00Z" }));
  assert.equal(t?.status, "other");
  assert.equal(t?.bucket, "unknown");
  assert.equal(t?.title, "");
});

test("a malformed JSONL line throws an error naming the line number", () => {
  const text = '{"id":"session_test_0300","updated_at":"2026-11-01T00:00:00Z"}\n\n{not json}\n';
  assert.throws(() => parseSessions(text), /line 3: invalid JSON/);
});

test("a row without an id, or an element that is not an object, names its line", () => {
  assert.throws(() => parseSessions('{"title":"x"}'), /line 1: .*no id/);
  assert.throws(() => parseSessions("[1]"), /line 1: expected a session object/);
  assert.throws(
    () => parseSessions('{"id":"session_test_0400"}'),
    /line 1: session session_test_0400 has no updated_at/,
  );
});

test("empty input is no sessions", () => {
  assert.deepEqual(parseSessions(""), []);
  assert.deepEqual(parseSessions("\n  \n"), []);
});

test("dedupeSessions keeps the later updatedAt across separate files", () => {
  const older = session({ id: "session_test_0001", updatedAt: "2026-11-01T00:00:00.000Z" });
  const newer = session({ id: "session_test_0001", updatedAt: "2026-11-02T00:00:00.000Z" });
  assert.deepEqual(dedupeSessions([newer, older]), [newer]);
  assert.deepEqual(dedupeSessions([older, newer]), [newer]);
});
