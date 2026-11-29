// One session id per line; blank lines are ignored.
export function parseUntrusted(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
}
