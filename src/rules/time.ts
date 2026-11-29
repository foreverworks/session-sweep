// Time arithmetic. Time enters only through the `now` input; nothing here reads a clock.

const MS_PER_HOUR = 3_600_000;

export function parseTime(value: string, what: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid time for ${what}: "${value}"`);
  }
  return ms;
}

// Hours from the end of the last turn (else the last update) to now, never negative.
export function idleHoursOf(
  session: { readonly id: string; readonly turnEndedAt: string | null; readonly updatedAt: string },
  nowMs: number,
): number {
  const since =
    session.turnEndedAt !== null
      ? parseTime(session.turnEndedAt, `turnEndedAt of ${session.id}`)
      : parseTime(session.updatedAt, `updatedAt of ${session.id}`);
  return Math.max(0, (nowMs - since) / MS_PER_HOUR);
}

// "4.2 days" from one day up, "5.0 hours" below it.
export function formatIdle(hours: number): string {
  return hours < 24 ? `${hours.toFixed(1)} hours` : `${(hours / 24).toFixed(1)} days`;
}
