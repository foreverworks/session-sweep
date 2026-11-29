import type { Trigger } from "../types.ts";
import { isObj, parseLines, pick, rowsOf, str } from "./json.ts";

// Reads list_triggers pages or arrays of triggers. The same id keeps the last.
export function parseTriggers(text: string): Trigger[] {
  const byId = new Map<string, Trigger>();
  for (const { line, value } of parseLines(text)) {
    for (const row of rowsOf(value)) {
      const id = isObj(row) ? str(row["id"]) : null;
      if (!isObj(row) || id === null || id === "") {
        throw new Error(`line ${line}: expected a trigger object with an id`);
      }
      byId.set(id, {
        id,
        name: str(row["name"]) ?? "",
        enabled: row["enabled"] !== false,
        targetSessionId: str(pick(row, "persistent_session_id", "targetSessionId")),
        nextRunAt: str(pick(row, "next_run_at", "nextRunAt")),
      });
    }
  }
  return [...byId.values()];
}
