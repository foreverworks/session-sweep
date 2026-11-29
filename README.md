# session-sweep

Sort your open Claude Code sessions into archive, keep and unclear, with plain rules, and get a reason for every one.

If you run many Claude Code sessions (Remote Control, cloud, scheduled), the session list grows into the hundreds. Most of them are done. A few are waiting on you. A few look done but hide an unpushed branch or a red CI run. Cleaning up by hand means opening each transcript to find out which is which, and nobody does that twice.

session-sweep reads the lists you already have and applies a short, fixed set of rules in a fixed order. Each session gets one verdict and one sentence saying why, so you can check any decision in a few seconds. Sessions it cannot settle are marked `unclear`, and it tells you who to ask next.

## What it never does

- It never calls the sessions API. It reads files you give it and writes a plan. Whoever holds the session tools does the fetching and the archiving.
- It never deletes anything. The only action it can recommend is archiving, and archiving is reversible: `unarchive_session` brings a session back.
- It archives only sessions its plan lists, never more than `maxArchivePerRun` per run, and never one that a protection rule holds.
- It runs as a dry run by default. In a dry run the archive list is empty, so there is nothing to act on by accident.
- The same input always gives the same plan. The CLI has no network or randomness of its own. Pass `--now` to pin the clock and replay a run; without it the CLI uses the current time.

## How it fits

session-sweep is a command-line tool, not an agent. It needs someone to fetch the data and act on the plan. That is typically an agent session that has the `claude-code-remote` tools (`list_sessions`, `list_triggers`, `archive_session`). The agent saves each page of results to a file, runs the CLI, and then archives the ids in the plan, one call per id.

```
list_sessions pages ─┐
list_triggers pages ─┼─> session-sweep plan ──> plan.json ──> report
answers (optional) ──┘          │                    └──> archive-list (archive mode only)
                                └──> jev-request ──> questions for the next driver
```

A headless `claude -p` run does not have those session tools, so it cannot fetch the lists or archive anything. For a nightly run, use a scheduled session or a Remote Control session, and let that session call the tools.

You can also run it by hand: save the output of the session tools to files, run `plan`, and read the report.

The lists must be complete: save every page of `list_sessions` and of `list_triggers`. A session or trigger that is missing from the files cannot protect anything, so a parent whose open child is missing, or a session whose scheduled task is missing, can be archived by mistake.

## Install

You need Node 26 or later. There is no build step: Node runs the TypeScript directly.

```sh
git clone https://github.com/foreverworks/session-sweep
cd session-sweep
npm ci        # only needed to run the checks; the CLI has no runtime dependencies
node src/cli.ts --help
```

Installing it globally with `npm install -g` does not work yet. Node does not strip types from files under `node_modules`, and the CLI is TypeScript source, so run it from a clone.

## Quick start

Save every page of `list_sessions` output as `pages/sessions-1.json`, `pages/sessions-2.json` and so on, and every page of `list_triggers` output as `pages/triggers-1.json` and so on. Keep the two kinds apart, so a glob never mixes them. Then:

```sh
# 1. Plan. Nothing is archived; this is a dry run.
node src/cli.ts plan \
  --sessions pages/sessions-*.json \
  --triggers pages/triggers-*.json \
  --self session_example_00 \
  --out plan.json

# 2. Read the reasons.
node src/cli.ts report --plan plan.json

# 3. Optional: ask Jev about the unclear ones (see "Unclear sessions" below).
node src/cli.ts jev-request --plan plan.json --sessions pages/sessions-*.json --items items.jsonl

# 4. When you trust the plan, run it in archive mode and list the ids.
#    Archive mode needs --self, so the sweep never archives its own session.
echo '{"mode": "archive"}' > config.json
node src/cli.ts plan --sessions pages/sessions-*.json --triggers pages/triggers-*.json \
  --self session_example_00 --config config.json --out plan.json
node src/cli.ts archive-list --plan plan.json

# 5. Check the rules against sessions you labelled yourself (see "Measuring the rules").
node src/cli.ts eval --plan plan.json --labels labels.tsv
```

A `--sessions`, `--triggers` or `--answers` file with nothing in it is an error, because it is almost always a failed fetch. A real empty page, `{"data": []}`, is fine.

| Command | What it does |
|---|---|
| `plan` | Reads sessions, triggers, answers and config. Writes the plan as JSON and a one-line summary to stderr. |
| `report` | Prints the plan as Markdown, or JSON with `--format json`. |
| `jev-request` | Writes one line per session whose next driver is Jev, and prints the rest of the batch request. |
| `archive-list` | Prints the ids to archive, one per line. Prints nothing in a dry run and says so on stderr. |
| `eval` | Compares the plan with your labels and prints a confusion matrix and the precision of `archive`. |

A real run, on the synthetic files in `test/fixtures` (`--now` pins the clock, so you get the same output):

```sh
node src/cli.ts plan \
  --sessions test/fixtures/sessions-page.json test/fixtures/session-get.json test/fixtures/sessions.jsonl \
  --triggers test/fixtures/triggers.json \
  --self session_test_0003 --now 2026-11-10T00:00:00Z --out plan.json
# stderr: archive 3, keep 2, unclear 1 (jev 1); dry-run
node src/cli.ts report --plan plan.json
```

```
# Session sweep report

Plan made 2026-11-10T00:00:00.000Z. Mode: dry-run (nothing is archived).

- archive: 3
- keep: 2
- unclear: 1 (next: jev 1)

## Would archive (3)

| Title | Id | Rule | Reason | Idle days |
| --- | --- | --- | --- | --- |
| Fix the date parser | `session_test_0001` | finished | Finished 7.6 days ago, nothing waits on anyone. | 7.6 |
| Draft \| the release notes second line | `session_test_0002` | stale-owner-question | It has waited 6.5 days for an answer, more than the 3 days allowed. | 6.5 |
| Snapshot camel | `session_test_0006` | finished | Finished 3.6 days ago, nothing waits on anyone. | 3.6 |

## Waiting on the owner (0)

None.

## Unclear (1)

| Title | Id | Rule | Reason | Idle days | Next driver |
| --- | --- | --- | --- | --- | --- |
| Snapshot snake | `session_test_0007` | failed-turn | Its last turn failed, which may hide a problem nobody saw. | 2.6 | jev |

## Archived ids

None.
```

The two sessions it kept are the one named by `--self` and one that a scheduled task targets.

## The rules

Sessions that are already archived are dropped first. Every other session gets exactly one decision, from the first rule that matches. Protections run first and nothing overrides them. Age is measured from the end of the last turn when the data has it, else from the last update.

| # | Rule | Verdict | Why |
|---|---|---|---|
| 1 | `self` | keep | The session running the sweep must not archive itself. |
| 2 | `running` | keep | Its status is running, or its bucket is working. Work is in progress. |
| 3 | `protected` | keep | It carries a tag in `protectTags` or its title matches `protectTitlePatterns`. Remote Control servers belong here. |
| 4 | `scheduled-wake` | keep | An enabled scheduled task targets it, so it is meant to wake up again. |
| 5 | `untrusted-device` | keep | Its id is in your untrusted list (`--untrusted`, a text file with one id per line; blank lines and `#` comments are skipped). Only you can look at it, from a trusted device. Flagged `owner-attention`. |
| 6 | `open-child` | keep | Another open session names it as its parent, and that child is not archived by this plan. |
| 7 | `answered` | per answer | A driver (Jev, a model or a person) already gave a verdict. The owner outranks the model, which outranks Jev. Within one driver the last line read wins. |
| 8 | `stale-owner-question` | archive | It asked you something and has waited longer than `staleQuestionDays`. Flagged `stale`. |
| 8 | `fresh-owner-question` | keep | It asked you something recently, so it stays. The report lists it under what waits on you. |
| 9 | `failed-turn` | unclear | The last turn failed. It may hide a red CI run nobody saw. |
| 10 | `hold-cue` | unclear | Its summary mentions unpushed work, a red CI run or a deadline, per `holdCues`. |
| 11 | `recently-finished` | keep | It completed less than `completedIdleHours` ago. You may still want to read it. |
| 11 | `finished` | archive | It completed and has been quiet for longer than that. |
| 12 | `review-ready` | unclear | The platform puts finished and unfinished work in the same bucket, so the bucket alone says nothing. |
| 13 | `unknown-state` | unclear | The state is none of the above. |
| after | `over-cap` | keep | More sessions qualify than `maxArchivePerRun` allows. The oldest go first, the rest wait for the next run. |

Rule 6 is resolved until nothing changes: children are decided first, then parents. A parent whose children are all archived in this run is judged on its own.

## Configuration

A config file is JSON. It may hold any subset of these keys, and the rest take the defaults. An unknown key, or a value of the wrong type, is an error that names the key.

| Key | Default | Meaning |
|---|---|---|
| `mode` | `"dry-run"` | `"dry-run"` plans only. `"archive"` fills the archive list. |
| `staleQuestionDays` | `3` | An owner question older than this is archived as stale. |
| `completedIdleHours` | `72` | A finished session stays this long before it is archived. |
| `protectTags` | `["remote-control-cli"]` | Sessions with any of these tags are never archived. |
| `protectTitlePatterns` | `[]` | Case-insensitive regular expressions. A matching title is never archived. |
| `holdCues` | see below | Case-insensitive regular expressions. A match in the post-turn summary turns a finished session into `unclear`. |
| `drivers` | `["jev", "model", "owner"]` | Who settles an unclear session, in order. |
| `jev.archiveAbove` | `0.85` | Jev's probability at or above this archives the session. |
| `jev.keepBelow` | `0.15` | Jev's probability at or below this keeps it. In between, it stays unclear. |
| `maxArchivePerRun` | `60` | A run never archives more than this many sessions. |

The default `holdCues` look for `unpushed`, `not (yet) pushed`, `uncommitted`, a CI run that is red or failing, `deadline` and `due on` or `due by`.

## Unclear sessions

Some sessions a rule cannot settle. Instead of guessing, session-sweep marks them `unclear` and lists who to ask next. The ladder is set by `drivers`, and each step is optional:

1. **Jev** is a judgment service from TypeSafe that returns a calibrated probability, "how likely is it that this session is finished?", for many rows in one call. `jev-request` writes the sessions to ask about, with a small state for each: title, bucket, idle days, the post-turn summary and the goal. At or above `jev.archiveAbove` the session is archived, at or below `jev.keepBelow` it is kept, and in between it moves on.
2. **A model** reads what is left, such as the summary and the end of the transcript, and answers with a verdict and a reason.
3. **A person** gets only the sessions nothing else could settle.

Answers go back in as JSONL, one line per session, through `--answers`. A Jev `ask_batch` reply is accepted as it comes:

```json
{"id": "session_example_04", "by": "model", "verdict": "keep", "reason": "A branch is unpushed."}
{"id": "session_example_05", "by": "owner", "verdict": "archive"}
```

Answers are ranked by who gave them: the owner first, then a model, then Jev. Within one driver the last line read wins, in file order, so an answers file passed later on the command line wins over an earlier one. Answers carry no timestamps. A protection rule still holds over any answer. If you leave Jev out of `drivers`, the ladder starts at the next step.

## An example nightly flow

For an agent session that holds the session tools:

1. Fetch every page of `list_sessions` and `list_triggers` and save each page to a file.
2. Run `plan` with `--self` set to the session's own id. This is the dry-run plan.
3. Run `jev-request`, call Jev's `ask_batch` with the items and the printed questions, save the reply, and run `plan` again with `--answers`.
4. For the sessions still unclear, have a model read the summary and the end of the transcript, and save its verdicts as answers. Run `plan` again.
5. Ask a person only about what remains, through whatever channel they read. Save their answers and run `plan` once more.
6. Set `mode` to `archive`, run `plan`, and call `archive_session` for each id from `archive-list`.
7. Run `report` and post it where you will read it. It ends with the archived ids, so any one can be undone with `unarchive_session`.

Skip any step you do not use. A run with no Jev, no model and no person still works: those sessions stay unclear and wait.

## Measuring the rules

Before you trust the rules on your own list, check them against your own judgment. Label some sessions in a TSV file: the session id in the first column, a verdict in any other column. The verdict is `ARCHIVE`, `ARCHIVE-STALE` or `KEEP`, in any case. Other columns are ignored, so you can leave your notes in them.

```
session_example_01	ARCHIVE	done, merged
session_example_02	ARCHIVE-STALE	asked a question nobody answered
session_example_03	KEEP	still waiting on me
```

```sh
node src/cli.ts eval --plan plan.json --labels labels.tsv
```

`eval` prints a confusion matrix of your labels against the verdicts (`ARCHIVE-STALE` counts as archive, and `unclear` has its own column), then the precision of `archive`, then every mismatch with its id, rule and reason. Precision is the number that matters. An archived session that should have stayed is the costly mistake; a kept session that could have gone costs you one more line in the list.

## Design

The data formats, the exact rule order and the code layout are in [docs/design.md](docs/design.md).

## Contributing

Issues and pull requests are welcome. The code is TypeScript run directly by Node, with no runtime dependencies. It uses pure functions and plain records, and only `src/cli.ts` touches files. Tests use synthetic fixtures, never real sessions. Before you open a pull request, run:

```sh
npm run check
```

It type-checks the code and runs the tests.

## License

[MIT](LICENSE)
