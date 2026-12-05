/** Path of Studio's analytics query endpoint. */
export const JOIN_PATH = "/youtubei/v1/yta_web/join";
/** Path of the endpoint that serves the insight tabs. */
export const BROWSE_PATH = "/youtubei/v1/browse";

export interface TransportResponse {
  /** HTTP status. */
  status: number;
  /** The parsed JSON body, or `undefined` when the body was not JSON. */
  json: unknown;
}

/**
 * Sends one request to Studio. This is the only seam between the core and a session.
 *
 * Implementations (the in-page browser transport, a fake for tests, a later direct HTTP transport) must:
 * - send `body` as JSON with POST to `https://studio.youtube.com<path>` plus whatever query string the session needs;
 * - add Studio's `context` block to the body when the body has none, and the headers the session needs;
 * - resolve with the status and parsed body for every HTTP answer, 4xx and 5xx included;
 * - reject only when no HTTP answer arrived (network error, page closed, aborted).
 */
export interface Transport {
  post(path: string, body: unknown, options?: { signal?: AbortSignal }): Promise<TransportResponse>;
}
