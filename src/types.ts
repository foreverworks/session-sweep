// The shared vocabulary. Every module reads and returns these plain records;
// nothing here holds behaviour.

export type SessionStatus = "running" | "idle" | "archived" | "other";

export type Bucket =
  | "working"
  | "blocked"
  | "review_ready"
  | "completed"
  | "failed"
  | "unknown";

// One session, normalised from whatever the sessions API returned
// (a list_sessions row, a get_session record or a snapshot line).
export type Session = {
  readonly id: string;
  readonly title: string;
  readonly status: SessionStatus;
  readonly bucket: Bucket;
  readonly createdAt: string; // ISO 8601
  readonly updatedAt: string; // ISO 8601
  // When the last turn ended, ISO 8601. Preferred over updatedAt for age,
  // because bulk operations touch updatedAt without any real activity.
  readonly turnEndedAt: string | null;
  readonly parentId: string | null;
  readonly tags: readonly string[];
  readonly environmentKind: string | null;
  readonly origin: string | null;
  readonly connection: string | null;
  // The platform's own post-turn summary. Empty string when absent.
  readonly needsAction: string;
  readonly recentAction: string;
  readonly statusCategory: string | null;
  readonly statusDetail: string | null;
  readonly goal: { readonly condition: string; readonly met: boolean } | null;
};

// A scheduled task, reduced to what matters here: will it wake a session?
export type Trigger = {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly targetSessionId: string | null;
  readonly nextRunAt: string | null; // ISO 8601
};

export type Mode = "dry-run" | "archive";

export type Driver = "jev" | "model" | "owner";

export type Config = {
  readonly mode: Mode;
  // An owner question unanswered this long is archived as stale.
  readonly staleQuestionDays: number;
  // A finished session stays this long before it is archived.
  readonly completedIdleHours: number;
  // Sessions that must never be archived: Remote Control servers and the like.
  readonly protectTags: readonly string[];
  readonly protectTitlePatterns: readonly string[]; // regular expressions, case-insensitive
  // Text in needsAction, recentAction or statusDetail that turns a clean
  // "finished" into "unclear" (unpushed work, a red CI run, a deadline).
  readonly holdCues: readonly string[]; // regular expressions, case-insensitive
  // Who settles an unclear session, in order. Each one may leave it unclear.
  readonly drivers: readonly Driver[];
  // Jev's probability that a session is finished: at or above archiveAbove
  // it is archived, at or below keepBelow it is kept, between it stays unclear.
  readonly jev: { readonly archiveAbove: number; readonly keepBelow: number };
  // A run never archives more than this many sessions; the rest wait.
  readonly maxArchivePerRun: number;
};

export type Verdict = "archive" | "keep" | "unclear";

export type DecidedBy = "rules" | Driver;

export type RuleId =
  | "self"
  | "running"
  | "protected"
  | "scheduled-wake"
  | "untrusted-device"
  | "open-child"
  | "answered"
  | "fresh-owner-question"
  | "stale-owner-question"
  | "failed-turn"
  | "hold-cue"
  | "recently-finished"
  | "finished"
  | "review-ready"
  | "unknown-state"
  | "over-cap";

export type Flag = "stale" | "owner-attention";

export type Decision = {
  readonly id: string;
  readonly title: string;
  readonly verdict: Verdict;
  readonly rule: RuleId;
  readonly reason: string; // one plain sentence a person can check
  readonly decidedBy: DecidedBy;
  readonly flags: readonly Flag[];
  readonly idleHours: number;
};

// A driver's answer for one session. Jev answers with a probability;
// a model or the owner answers with a verdict.
export type Answer = {
  readonly id: string;
  readonly by: Driver;
  readonly verdict?: Verdict;
  readonly p?: number; // probability the session is finished, Jev only
  readonly reason?: string;
};

export type Inputs = {
  readonly sessions: readonly Session[];
  readonly triggers: readonly Trigger[];
  readonly answers: readonly Answer[];
  // Sessions the API refused to read or archive from this device.
  readonly untrusted: readonly string[];
  readonly selfId: string | null;
  readonly now: string; // ISO 8601
};

export type Plan = {
  readonly mode: Mode;
  readonly now: string;
  readonly decisions: readonly Decision[];
  // Ids to archive this run: empty in dry-run, capped by maxArchivePerRun.
  readonly toArchive: readonly string[];
  // The driver to ask next for each unclear session, or null when none is left.
  readonly nextDriver: Readonly<Record<string, Driver | null>>;
};
