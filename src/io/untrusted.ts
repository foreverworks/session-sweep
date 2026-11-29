// One session id per line. Blank lines and lines starting with `#` are ignored.
export function parseUntrusted(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
}
