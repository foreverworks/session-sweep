# Design

session-sweep decides which Claude Code sessions are finished. It never talks to
the sessions API itself: whoever runs it (a person, or an agent session that holds
the session tools) fetches the lists, saves them as files, runs the CLI, and acts
on its plan. The CLI is a pure function from files to a plan, so the same input
always gives the same plan, and a dry run is just a plan nobody acts on.

```
list_sessions pages ─┐
list_triggers pages ─┼─> session-sweep plan ──> plan.json ──> report.md
answers (Jev, model, ─┘          │                    └──> archive list (archive mode only)
owner), untrusted ids            └──> session-sweep jev-request ──> items.jsonl + questions.json
```

## Layout

- `src/types.ts`: the shared records. No behaviour.
- `src/rules/`: the rules engine. Pure: `decide(inputs, config) -> Plan`.
- `src/io/`: parsers that turn API output into `Session`, `Trigger` and `Answer` records,
  and the config loader with its defaults. Pure functions over strings; reading files
  happens only in the CLI.
- `src/report.ts`: plan to Markdown, pure.
- `src/eval.ts`: plan against labelled verdicts, pure.
- `src/cli.ts`: argument parsing and file I/O, the only module with effects.
- `test/`: `node:test` files, synthetic fixtures only (`test/fixtures/`), never real sessions.

Code style: TypeScript only, run directly by Node's type stripping (no build step), so only
erasable syntax (no enums, namespaces or parameter properties). Pure functions and plain
readonly records; no classes, no mutation of inputs, effects only in `cli.ts`. No runtime
dependencies.

## Rules

Archived sessions are dropped first. Every other session gets exactly one decision. The
protections run first and nothing overrides them; then a driver's answer, if there is one;
then the classification. First match wins.

Age (`idleHours`) is measured from `turnEndedAt` when present, else `updatedAt`, to `now`.

Protections, verdict `keep`:

1. `self`: the session running the sweep (`selfId`).
2. `running`: `status` is `running` or `bucket` is `working`.
3. `protected`: a tag in `protectTags`, or the title matches a `protectTitlePatterns` entry
   (Remote Control servers).
4. `scheduled-wake`: an enabled trigger targets it (`targetSessionId`).
5. `untrusted-device`: its id is in `untrusted`. Flag `owner-attention`: only the owner can
   look at it, from a trusted device.
6. `open-child`: another open session names it as `parentId` and that child is not
   archived by this plan. Resolved as a fixed point: decide children first, then parents,
   repeating until nothing changes (a parent whose children are all archived this run is
   judged on its own).

Driver answers (rule `answered`), for sessions no protection holds:

7. The latest answer for the id, in driver order (owner over model over Jev): a `verdict`
   is taken as given; a Jev `p` at or above `jev.archiveAbove` archives, at or below
   `jev.keepBelow` keeps, anything between leaves the session to the classification below,
   and `nextDriver` moves past `jev`. `decidedBy` names the driver.

Classification:

8. Owner question (`bucket` is `blocked`, or `needsAction` is not empty):
   - `stale-owner-question`: idle more than `staleQuestionDays` days. `archive`, flag `stale`.
   - `fresh-owner-question`: otherwise `keep`.
9. `failed-turn`: `bucket` is `failed`. `unclear` (it may hide a red CI run nobody saw).
10. `hold-cue`: any `holdCues` pattern matches `needsAction`, `recentAction` or
    `statusDetail`. `unclear`.
11. `bucket` is `completed`:
    - `recently-finished`: idle less than `completedIdleHours`. `keep`.
    - `finished`: otherwise `archive`.
12. `review-ready`: `bucket` is `review_ready` (finished and unfinished work both land
    here). `unclear`.
13. `unknown-state`: anything else. `unclear`.

After the rules: in `archive` mode, `toArchive` is every `archive` decision, oldest first, cut
at `maxArchivePerRun`; the ones past the cut become `keep` with rule `over-cap`. In
`dry-run` mode `toArchive` is always empty and decisions are left as they are.

`nextDriver[id]` for each `unclear` decision is the first entry of `config.drivers` that
has not answered that id yet, or `null` when all have.

## Defaults

```json
{
  "mode": "dry-run",
  "staleQuestionDays": 3,
  "completedIdleHours": 72,
  "protectTags": ["remote-control-cli"],
  "protectTitlePatterns": [],
  "holdCues": [
    "\\bunpushed\\b", "\\bnot (yet )?pushed\\b", "\\buncommitted\\b",
    "\\bCI\\b[^.]*\\b(red|fail(s|ed|ing)?)\\b", "\\bdeadline\\b", "\\bdue (on|by)\\b"
  ],
  "drivers": ["jev", "model", "owner"],
  "jev": { "archiveAbove": 0.85, "keepBelow": 0.15 },
  "maxArchivePerRun": 60
}
```

A config file is JSON and holds any subset of these keys; the rest take the defaults. An
unknown key, or a value of the wrong type, is an error that names the key.

## Input formats

`--sessions` takes any number of files. Each file is JSON or JSONL and may hold, in any mix:

- a `list_sessions` page: `{"ccr": {"data": [row, ...]}}` or `{"data": [row, ...]}`;
- a `get_session` result: `{"ccr": {row}}` or a bare row;
- an array of rows;
- a snapshot line in session-sweep's own flat shape (the `Session` fields, camelCase or the
  snake_case below).

A row is read field by field: `id`, `title`, `session_status`
(`SESSION_STATUS_RUNNING` -> `running`, `..._IDLE` -> `idle`, `..._ARCHIVED` -> `archived`),
`status_bucket` (`SESSION_STATUS_BUCKET_COMPLETED` -> `completed`, and so on), `created_at`,
`updated_at`, `parent_session_id`, `tags`, `environment_kind`, `origin`, `connection_status`,
and the post-turn summary from `post_turn_summary` or `external_metadata.post_turn_summary`
(`needs_action`, `recent_action`, `status_category`, `status_detail`), the last turn's end
from `external_metadata.turn.ended_at` (epoch milliseconds) and the goal from
`external_metadata.goal` (`condition`, `met`). The same id seen twice keeps the record with
the later `updatedAt`.

`--triggers` takes `list_triggers` pages (`{"data": [...]}`) or arrays: `id`, `name`,
`enabled`, `persistent_session_id` (the target), `next_run_at`.

`--answers` takes JSONL `Answer` lines, or a Jev `ask_batch` reply
(`{"results": [{"id", "answers": {"finished": {"noul": 0.97}}}]}`), read as `by: "jev"`
with `p` from `noul`.

`--untrusted` takes a text file, one session id per line.

`--labels` (eval) takes TSV with the session id in column 1 and a verdict in any column,
one of `ARCHIVE`, `ARCHIVE-STALE`, `KEEP` (case-insensitive); other columns are ignored.

## CLI

```
session-sweep plan --sessions <file>... [--triggers <file>...] [--answers <file>...]
                   [--untrusted <file>] [--config <file>] [--self <id>] [--now <iso>]
                   [--out <plan.json>]
session-sweep jev-request --plan <plan.json> --sessions <file>... --items <items.jsonl>
session-sweep report --plan <plan.json> [--format md|json]
session-sweep archive-list --plan <plan.json>
session-sweep eval --plan <plan.json> --labels <file>
```

- `plan` writes the plan JSON to `--out` (or stdout) and a one-line summary to stderr
  (`archive 12, keep 30, unclear 5 (jev 5); dry-run`).
- `jev-request` writes one `{"id", "state"}` line per session whose `nextDriver` is `jev`
  to `--items`, and prints the rest of the `ask_batch` arguments (`questions`,
  `thresholds`) as JSON on stdout. The state holds only `title`, `bucket`, `idle_days`
  (one decimal), `needs_action`, `recent_action`, `status_detail` and `goal`.
- `report` prints Markdown: the counts, then the archived (or would-archive, in dry-run)
  sessions with rule and reason, then what waits on the owner (`fresh-owner-question`,
  `owner-attention`), then the unclear ones with their next driver, then the ids archived,
  for undo with `unarchive_session`.
- `archive-list` prints `toArchive`, one id per line. In dry-run it prints nothing and says
  so on stderr.
- `eval` prints a confusion matrix of labels against verdicts (`ARCHIVE-STALE` counts as
  archive; `unclear` is its own column), precision of `archive` (the number that matters:
  an archived session that should have stayed is the costly mistake), and every mismatch
  with id, rule and reason.
- Exit codes: 0 success, 1 a usage or input error with one line naming it, nothing else.
