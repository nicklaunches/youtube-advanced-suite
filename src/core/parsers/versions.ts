/**
 * Version of each parser. Bump a number when the parser's output changes for the same input, so `reparse` knows which
 * stored payloads were read by an older parser.
 */
export const PARSER_VERSIONS = {
  table: 1,
  totals: 1,
  daily: 1,
  breakdown: 1,
  trafficDetails: 1,
  lookups: 2,
  insights: 1,
  channelInsights: 1,
  comments: 1,
} as const;

export type ParserName = keyof typeof PARSER_VERSIONS;

/** A single number that changes whenever any parser changes; stored with every raw payload and every run. */
export const PARSER_SET_VERSION: number = Object.values(PARSER_VERSIONS).reduce((a, b) => a + b, 0);
