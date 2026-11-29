import type { Decision, Plan } from "./types.ts";

export type Format = "md" | "json";

// A cell must not break the table: escape pipes, backslashes and angle
// brackets, and fold line breaks to spaces.
export function cell(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/</g, "&lt;")
    .replace(/\r\n|\r|\n/g, " ")
    .trim();
}

const days = (hours: number): string => (hours / 24).toFixed(1);

function table(
  head: readonly string[], rows: readonly (readonly string[])[],
): string[] {
  if (rows.length === 0) return ["None.", ""];
  return [
    `| ${head.join(" | ")} |`,
    `|${head.map(() => " --- ").join("|")}|`,
    ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`),
    "",
  ];
}

const oldestFirst = (a: Decision, b: Decision): number =>
  b.idleHours - a.idleHours || a.id.localeCompare(b.id);

function decisionRows(ds: readonly Decision[]): string[][] {
  return ds.map((d) => [d.title, `\`${d.id}\``, d.rule, d.reason, days(d.idleHours)]);
}

export function renderReport(plan: Plan, format: Format): string {
  if (format === "json") return JSON.stringify(plan, null, 2) + "\n";
  const by = (v: Decision["verdict"]) => plan.decisions.filter((d) => d.verdict === v);
  const unclear = by("unclear");
  const dry = plan.mode === "dry-run";
  const archived = dry
    ? by("archive").toSorted(oldestFirst)
    : plan.toArchive
        .map((id) => plan.decisions.find((d) => d.id === id))
        .filter((d): d is Decision => d !== undefined);
  const owner = plan.decisions
    .filter((d) => d.rule === "fresh-owner-question" || d.flags.includes("owner-attention"))
    .toSorted(oldestFirst);
  const head = ["Title", "Id", "Rule", "Reason", "Idle days"];
  const driverCount = (name: string): number =>
    unclear.filter((d) => (plan.nextDriver[d.id] ?? "none") === name).length;
  const next = ["jev", "model", "owner", "none"]
    .map((n) => [n, driverCount(n)] as const)
    .filter(([, n]) => n > 0)
    .map(([n, c]) => `${n} ${c}`);
  const nextText = next.length > 0 ? ` (next: ${next.join(", ")})` : "";
  return [
    "# Session sweep report",
    "",
    `Plan made ${plan.now}. Mode: ${plan.mode}${dry ? " (nothing is archived)" : ""}.`,
    "",
    `- archive: ${by("archive").length}`,
    `- keep: ${by("keep").length}`,
    `- unclear: ${unclear.length}${nextText}`,
    "",
    `## ${dry ? "Would archive" : "Archived"} (${archived.length})`,
    "",
    ...table(head, decisionRows(archived)),
    `## Waiting on the owner (${owner.length})`,
    "",
    ...table(head, decisionRows(owner)),
    `## Unclear (${unclear.length})`,
    "",
    ...table(
      [...head, "Next driver"],
      unclear.toSorted(oldestFirst).map((d) => [
        ...decisionRows([d])[0]!, plan.nextDriver[d.id] ?? "none",
      ]),
    ),
    "## Archived ids",
    "",
    ...(dry || plan.toArchive.length === 0
      ? ["None."]
      : [
          "Undo with `unarchive_session`:",
          "",
          "```",
          ...plan.toArchive,
          "```",
        ]),
    "",
  ].join("\n");
}
