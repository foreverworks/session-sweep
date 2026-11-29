import type { Label } from "./io/labels.ts";
import type { Plan, Verdict } from "./types.ts";

export type Mismatch = {
  readonly id: string;
  readonly title: string;
  readonly label: Label["verdict"];
  readonly verdict: Verdict;
  readonly rule: string;
  readonly reason: string;
};

export type Evaluation = {
  // matrix[label][verdict]: how many sessions with that label got that verdict.
  readonly matrix: Readonly<Record<Label["verdict"], Readonly<Record<Verdict, number>>>>;
  // Of the sessions the plan archives, the share labelled archive. Null when none.
  readonly precision: number | null;
  // Of the sessions labelled archive, the share the plan archives. Null when none.
  readonly recall: number | null;
  readonly mismatches: readonly Mismatch[];
  // Labelled ids the plan has no decision for (already archived, say).
  readonly missing: readonly string[];
};

const VERDICTS: readonly Verdict[] = ["archive", "keep", "unclear"];
const ratio = (n: number, d: number): number | null => (d === 0 ? null : n / d);

export function evaluate(plan: Plan, labels: readonly Label[]): Evaluation {
  const byId = new Map(plan.decisions.map((d) => [d.id, d] as const));
  const count = (l: Label["verdict"], v: Verdict): number =>
    labels.filter((x) => x.verdict === l && byId.get(x.id)?.verdict === v).length;
  const matrix = {
    archive: Object.fromEntries(VERDICTS.map((v) => [v, count("archive", v)])) as Record<Verdict, number>,
    keep: Object.fromEntries(VERDICTS.map((v) => [v, count("keep", v)])) as Record<Verdict, number>,
  };
  const archivedLabelled = matrix.archive.archive + matrix.keep.archive;
  const mismatches = labels.flatMap((l): Mismatch[] => {
    const d = byId.get(l.id);
    if (d === undefined || d.verdict === l.verdict) return [];
    return [{ id: l.id, title: d.title, label: l.verdict, verdict: d.verdict, rule: d.rule, reason: d.reason }];
  });
  // The costly mistakes (kept sessions that would be archived) come first.
  mismatches.sort((a, b) => Number(b.verdict === "archive") - Number(a.verdict === "archive"));
  return {
    matrix,
    precision: ratio(matrix.archive.archive, archivedLabelled),
    recall: ratio(matrix.archive.archive, matrix.archive.archive + matrix.archive.keep + matrix.archive.unclear),
    mismatches,
    missing: labels.filter((l) => !byId.has(l.id)).map((l) => l.id),
  };
}

const pct = (r: number | null): string => (r === null ? "n/a" : `${(r * 100).toFixed(1)}%`);

export function renderEvaluation(e: Evaluation): string {
  const row = (name: string, r: Record<Verdict, number>): string =>
    `${name.padEnd(14)}${VERDICTS.map((v) => String(r[v]).padStart(8)).join("")}`;
  return [
    `${"label \\ verdict".padEnd(14)}${VERDICTS.map((v) => v.padStart(8)).join("")}`,
    row("archive", e.matrix.archive),
    row("keep", e.matrix.keep),
    "",
    `archive precision: ${pct(e.precision)}`,
    `archive recall: ${pct(e.recall)}`,
    ...(e.missing.length > 0 ? ["", `labelled but not in the plan: ${e.missing.join(", ")}`] : []),
    "",
    `mismatches (${e.mismatches.length}):`,
    ...e.mismatches.map(
      (m) => `${m.id}\tlabel ${m.label}\tverdict ${m.verdict}\t${m.rule}\t${m.reason}`,
    ),
    "",
  ].join("\n");
}
