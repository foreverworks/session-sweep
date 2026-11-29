// Shared readers for JSON and JSONL text. Pure: strings in, values out.

export type Line = { readonly line: number; readonly value: unknown };

export type Obj = Readonly<Record<string, unknown>>;

export function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Reads a whole JSON document, or else JSONL (one value per non-blank line).
// A bad line throws an error that names its line number.
export function parseLines(text: string): readonly Line[] {
  if (text.trim() === "") return [];
  try {
    return [{ line: 1, value: JSON.parse(text) }];
  } catch {
    // Not one document: read it as JSONL.
  }
  const out: Line[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (raw.trim() === "") return;
    try {
      out.push({ line: i + 1, value: JSON.parse(raw) });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`line ${i + 1}: invalid JSON (${why})`);
    }
  });
  return out;
}

// Flattens the shapes the sessions API wraps rows in: arrays, `{data: [...]}`,
// `{ccr: ...}`, or a bare row.
export function rowsOf(v: unknown): readonly unknown[] {
  if (Array.isArray(v)) return v.flatMap(rowsOf);
  if (isObj(v)) {
    if ("ccr" in v) return rowsOf(v["ccr"]);
    if (Array.isArray(v["data"])) return rowsOf(v["data"]);
    return [v];
  }
  return [v];
}

export function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

// First present key of an object, so snake_case and camelCase both read.
export function pick(o: Obj, ...keys: readonly string[]): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}
