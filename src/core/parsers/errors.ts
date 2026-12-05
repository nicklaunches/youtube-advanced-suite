/** A response did not have the shape a parser needs. `path` names the missing or malformed field. */
export class ParseError extends Error {
  override name = "ParseError";
  readonly code = "parse_error";
  readonly path: string;
  readonly parser: string;
  readonly parserVersion: number;

  constructor(parser: string, parserVersion: number, path: string, message: string) {
    super(`${parser} v${parserVersion}: ${path}: ${message}`);
    this.parser = parser;
    this.parserVersion = parserVersion;
    this.path = path;
  }
}
