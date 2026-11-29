import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultConfig, parseConfig } from "../src/io/config.ts";
import { fixture } from "./helpers.ts";

test("defaults match the design", () => {
  assert.equal(defaultConfig.mode, "dry-run");
  assert.equal(defaultConfig.staleQuestionDays, 3);
  assert.equal(defaultConfig.completedIdleHours, 72);
  assert.deepEqual(defaultConfig.protectTags, ["remote-control-cli"]);
  assert.deepEqual(defaultConfig.protectTitlePatterns, []);
  assert.equal(defaultConfig.holdCues.length, 6);
  assert.deepEqual(defaultConfig.drivers, ["jev", "model", "owner"]);
  assert.deepEqual(defaultConfig.jev, { archiveAbove: 0.85, keepBelow: 0.15 });
  assert.equal(defaultConfig.maxArchivePerRun, 60);
  for (const cue of defaultConfig.holdCues) new RegExp(cue, "i");
});

test("an empty object is the defaults", () => {
  assert.deepEqual(parseConfig("{}"), defaultConfig);
});

test("a partial file merges over the defaults, jev key by key", () => {
  const c = parseConfig(fixture("config.json"));
  assert.equal(c.mode, "archive");
  assert.equal(c.maxArchivePerRun, 5);
  assert.deepEqual(c.jev, { archiveAbove: 0.9, keepBelow: 0.15 });
  assert.equal(c.staleQuestionDays, 3);
  assert.deepEqual(c.holdCues, defaultConfig.holdCues);
});

test("an unknown key is rejected and named", () => {
  assert.throws(() => parseConfig('{"mod":"archive"}'), /unknown key "mod"/);
  assert.throws(() => parseConfig('{"jev":{"above":1}}'), /unknown key "jev.above"/);
});

test("wrong types and values are rejected with the key named", () => {
  const bad: readonly [string, RegExp][] = [
    ['{"mode":"live"}', /"mode"/],
    ['{"staleQuestionDays":"3"}', /"staleQuestionDays"/],
    ['{"completedIdleHours":-1}', /"completedIdleHours"/],
    ['{"maxArchivePerRun":1.5}', /"maxArchivePerRun"/],
    ['{"protectTags":"x"}', /"protectTags"/],
    ['{"protectTags":[1]}', /"protectTags"/],
    ['{"protectTitlePatterns":"x"}', /"protectTitlePatterns"/],
    ['{"holdCues":["("]}', /"holdCues\[0\]"/],
    ['{"holdCues":[3]}', /"holdCues\[0\]"/],
    ['{"drivers":["jev","bot"]}', /"drivers"/],
    ['{"jev":5}', /"jev"/],
    ['{"jev":{"archiveAbove":"high"}}', /"jev.archiveAbove"/],
    ['{"jev":{"keepBelow":2}}', /"jev.keepBelow"/],
    ['{"jev":{"keepBelow":0.9}}', /"jev.keepBelow"/],
  ];
  for (const [text, re] of bad) assert.throws(() => parseConfig(text), re, text);
});

test("invalid JSON and non-objects are rejected", () => {
  assert.throws(() => parseConfig("{"), /config: invalid JSON/);
  assert.throws(() => parseConfig("[]"), /expected a JSON object/);
});
