// Labelled verdicts for eval: TSV, session id in column 1, a verdict in any
// column (ARCHIVE, ARCHIVE-STALE or KEEP, case-insensitive).
export type Label = { readonly id: string; readonly verdict: "archive" | "keep" };

function verdictOf(cell: string): Label["verdict"] | null {
  const c = cell.trim().toUpperCase();
  if (c === "ARCHIVE" || c === "ARCHIVE-STALE") return "archive";
  if (c === "KEEP") return "keep";
  return null;
}

// A first line without a verdict is a header and is skipped; any later line
// without one is an error naming its line number.
export function parseLabels(text: string): Label[] {
  const out: Label[] = [];
  const seen = new Set<string>();
  let first = true;
  text.split(/\r?\n/).forEach((raw, i) => {
    if (raw.trim() === "") return;
    const cells = raw.split("\t");
    const id = (cells[0] ?? "").trim();
    const verdict = cells.slice(1).map(verdictOf).find((v) => v !== null) ?? null;
    const isFirst = first;
    first = false;
    if (verdict === null) {
      if (isFirst) return;
      throw new Error(`line ${i + 1}: no verdict (ARCHIVE, ARCHIVE-STALE or KEEP) for ${id}`);
    }
    if (seen.has(id)) throw new Error(`line ${i + 1}: duplicate label for ${id}`);
    seen.add(id);
    out.push({ id, verdict });
  });
  return out;
}
