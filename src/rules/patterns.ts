// Configured regular expressions, compiled once. An invalid one is an error that names it.

export type Patterns = {
  readonly titles: readonly RegExp[];
  readonly cues: readonly RegExp[];
};

function compile(key: string, sources: readonly string[]): readonly RegExp[] {
  return sources.map((source) => {
    try {
      return new RegExp(source, "i");
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid regular expression in ${key}: "${source}" (${why})`);
    }
  });
}

export function compilePatterns(config: {
  readonly protectTitlePatterns: readonly string[];
  readonly holdCues: readonly string[];
}): Patterns {
  return {
    titles: compile("protectTitlePatterns", config.protectTitlePatterns),
    cues: compile("holdCues", config.holdCues),
  };
}
