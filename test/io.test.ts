import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAnswers } from "../src/io/answers.ts";
import { parseLabels } from "../src/io/labels.ts";
import { parseTriggers } from "../src/io/triggers.ts";
import { parseUntrusted } from "../src/io/untrusted.ts";
import { fixture } from "./helpers.ts";

test("triggers: a page of list_triggers", () => {
  const ts = parseTriggers(fixture("triggers.json"));
  assert.equal(ts.length, 2);
  assert.deepEqual(ts[0], {
    id: "trig_test_01", name: "Check the build tomorrow", enabled: true,
    targetSessionId: "session_test_0005", nextRunAt: "2026-12-01T09:00:00Z",
  });
  assert.equal(ts[1]?.enabled, false);
  assert.equal(ts[1]?.targetSessionId, null);
});

test("triggers: arrays, JSONL, and a row without an id", () => {
  assert.equal(parseTriggers('[{"id":"t1"},{"id":"t2"}]').length, 2);
  assert.equal(parseTriggers('{"id":"t1"}\n{"id":"t1","name":"later"}\n')[0]?.name, "later");
  assert.throws(() => parseTriggers('{"data":[{"name":"x"}]}'), /line 1: expected a trigger/);
  assert.throws(() => parseTriggers("{\"id\":\"a\"}\nnope"), /line 2/);
});

test("answers: JSONL Answer lines", () => {
  const a = parseAnswers(fixture("answers.jsonl"));
  assert.deepEqual(a, [
    { id: "session_test_0005", by: "owner", verdict: "keep", reason: "Still reviewing it" },
    { id: "session_test_0006", by: "jev", p: 0.97 },
  ]);
});

test("answers: a Jev ask_batch reply is read as by jev with p from noul", () => {
  assert.deepEqual(parseAnswers(fixture("jev-reply.json")), [
    { id: "session_test_0006", by: "jev", p: 0.97 },
    { id: "session_test_0007", by: "jev", p: 0.12 },
  ]);
  // a row Jev failed on has no answers and is skipped
  assert.deepEqual(parseAnswers('{"results":[{"id":"x","error":"timeout"}]}'), []);
});

test("answers: a Jev reply with thresholds carries noul, certainty and verdict", () => {
  const reply = {
    results: [{ id: "s1", answers: { finished: { noul: 0.97, certainty: 0.94, verdict: "act" } } }],
    summary: { finished: { mean: 0.97 } }, thresholds: { finished: { act_above: 0.7 } },
    usage: { tokens: 10 }, ms: 120, saved: null, itemsFile: { sha256: "0" },
  };
  assert.deepEqual(parseAnswers(JSON.stringify(reply)), [{ id: "s1", by: "jev", p: 0.97 }]);
});

test("answers: a Jev reply without thresholds carries a bare number", () => {
  const reply = { results: [{ id: "t1", answers: { finished: 0.94 } }], models: ["jev-test"] };
  assert.deepEqual(parseAnswers(JSON.stringify(reply)), [{ id: "t1", by: "jev", p: 0.94 }]);
});

test("answers: errors name the line", () => {
  assert.throws(() => parseAnswers('{"id":"a","by":"robot","verdict":"keep"}'), /line 1: .*by/);
  assert.throws(() => parseAnswers('{"id":"a","by":"owner","verdict":"maybe"}'), /line 1: .*verdict/);
  assert.throws(() => parseAnswers('{"id":"a","by":"jev","p":1.5}'), /line 1: .*p must/);
  assert.throws(() => parseAnswers('{"id":"a","by":"jev"}'), /line 1: .*verdict or a p/);
  assert.throws(() => parseAnswers('{"by":"jev","p":0.5}'), /line 1: .*no id/);
  assert.throws(
    () => parseAnswers('{"id":"a","by":"jev","p":0.5}\n{oops'),
    /line 2: invalid JSON/,
  );
  assert.throws(
    () => parseAnswers('{"results":[{"id":"a","answers":{"finished":{"noul":"high"}}}]}'),
    /not a probability/,
  );
});

test("untrusted: one id per line, blanks ignored", () => {
  assert.deepEqual(parseUntrusted(fixture("untrusted.txt")), [
    "session_test_0002", "session_test_0007",
  ]);
  assert.deepEqual(parseUntrusted(" a \r\n\r\nb"), ["a", "b"]);
});

test("untrusted: lines starting with # are comments", () => {
  assert.deepEqual(parseUntrusted("# from the phone\na\n  # indented comment\nb # not a comment\n"), [
    "a", "b # not a comment",
  ]);
  assert.deepEqual(parseUntrusted("#only\n\n"), []);
});

test("labels: the verdict may sit in any column, the header is skipped", () => {
  assert.deepEqual(parseLabels(fixture("labels.tsv")), [
    { id: "session_test_0001", verdict: "archive" },
    { id: "session_test_0002", verdict: "keep" },
    { id: "session_test_0003", verdict: "keep" },
    { id: "session_test_0005", verdict: "archive" },
  ]);
});

test("labels: a later line without a verdict, or a duplicate id, is an error", () => {
  assert.throws(() => parseLabels("a\tKEEP\nb\tmaybe\n"), /line 2: no verdict/);
  assert.throws(() => parseLabels("a\tKEEP\na\tARCHIVE\n"), /line 2: duplicate/);
});
