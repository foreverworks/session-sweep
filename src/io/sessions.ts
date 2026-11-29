import type { Bucket, Session, SessionStatus } from "../types.ts";
import { isObj, parseLines, pick, rowsOf, str, type Obj } from "./json.ts";

const STATUSES: readonly SessionStatus[] = ["running", "idle", "archived"];
const BUCKETS: readonly Bucket[] = [
  "working", "blocked", "review_ready", "completed", "failed",
];

function enumOf<T extends string>(
  v: unknown, prefix: string, known: readonly T[], fallback: T,
): T {
  if (typeof v !== "string") return fallback;
  let s = v.trim().toLowerCase();
  if (s.startsWith(prefix.toLowerCase())) s = s.slice(prefix.length);
  return known.find((k) => k === s) ?? fallback;
}

// ISO strings pass through normalised; epoch milliseconds become ISO.
function toIso(v: unknown): string | null {
  const d =
    typeof v === "number" ? new Date(v)
    : typeof v === "string" && v !== "" ? new Date(v)
    : null;
  return d !== null && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

function obj(v: unknown): Obj {
  return isObj(v) ? v : {};
}

function strings(v: unknown): readonly string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function goalOf(v: unknown): Session["goal"] {
  if (!isObj(v) || typeof v["condition"] !== "string") return null;
  return { condition: v["condition"], met: v["met"] === true };
}

export function toSession(row: Obj): Session {
  const meta = obj(row["external_metadata"] ?? row["externalMetadata"]);
  const summary = obj(
    pick(row, "post_turn_summary", "postTurnSummary") ?? meta["post_turn_summary"],
  );
  const id = str(row["id"]);
  if (id === null || id === "") throw new Error("a session row has no id");
  const created = toIso(pick(row, "created_at", "createdAt"));
  const updated = toIso(pick(row, "updated_at", "updatedAt")) ?? created;
  if (updated === null) throw new Error(`session ${id} has no updated_at`);
  const turnEnded = toIso(
    pick(row, "turnEndedAt", "turn_ended_at") ?? obj(meta["turn"])["ended_at"],
  );
  const text = (snake: string, camel: string): string | null =>
    str(pick(summary, snake) ?? pick(row, camel, snake));
  return {
    id,
    title: str(row["title"]) ?? "",
    status: enumOf(
      pick(row, "session_status", "status"), "SESSION_STATUS_", STATUSES, "other",
    ),
    bucket: enumOf(
      pick(row, "status_bucket", "bucket"), "SESSION_STATUS_BUCKET_", BUCKETS, "unknown",
    ),
    createdAt: created ?? updated,
    updatedAt: updated,
    turnEndedAt: turnEnded,
    parentId: str(pick(row, "parent_session_id", "parentId", "parent_id")),
    tags: strings(row["tags"]),
    environmentKind: str(pick(row, "environment_kind", "environmentKind")),
    origin: str(row["origin"]),
    connection: str(pick(row, "connection_status", "connection")),
    needsAction: text("needs_action", "needsAction") ?? "",
    recentAction: text("recent_action", "recentAction") ?? "",
    statusCategory: text("status_category", "statusCategory"),
    statusDetail: text("status_detail", "statusDetail"),
    goal: goalOf(pick(row, "goal") ?? meta["goal"]),
  };
}

// The same id seen twice keeps the record with the later updatedAt (a tie keeps
// the later one in input order). Used across files as well as within one.
export function dedupeSessions(all: readonly Session[]): Session[] {
  const byId = new Map<string, Session>();
  for (const s of all) {
    const prev = byId.get(s.id);
    if (prev === undefined || Date.parse(s.updatedAt) >= Date.parse(prev.updatedAt)) {
      byId.set(s.id, s);
    }
  }
  return [...byId.values()];
}

// Reads any mix of list_sessions pages, get_session results, arrays and snapshot lines.
export function parseSessions(text: string): Session[] {
  const all: Session[] = [];
  for (const { line, value } of parseLines(text)) {
    for (const row of rowsOf(value)) {
      if (!isObj(row)) throw new Error(`line ${line}: expected a session object`);
      try {
        all.push(toSession(row));
      } catch (e) {
        throw new Error(`line ${line}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return dedupeSessions(all);
}
