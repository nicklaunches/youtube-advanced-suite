/**
 * The small browser surface the Studio session needs. The real driver runs `playwright-core` in a worker thread; tests
 * use a fake. Every page here is one the tool opened itself; the driver offers no way to reach other tabs.
 */

/** A request the page sent, as recorded from the network. */
export interface RecordedRequest {
  url: string;
  headers: Record<string, string>;
  /** The body as text (gzip bodies already inflated). */
  body: string;
}

export interface RecordResult {
  /** The page's own request, or null when the page ended on a sign-in page instead. */
  request: RecordedRequest | null;
  /** Where the page was when recording ended. */
  finalUrl: string;
}

export interface FetchResult {
  status: number;
  text: string;
}

/** A cookie as the browser holds it. `domain` starts with a dot for a domain cookie. */
export interface BrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  /** Unix seconds, or -1 for a cookie that ends with the browser session. */
  expires: number;
  secure: boolean;
  httpOnly: boolean;
}

export interface DriverPage {
  /** Navigates and resolves with the URL once the DOM is loaded. */
  goto(url: string, timeoutMs: number): Promise<string>;
  url(): Promise<string>;
  /**
   * Navigates to `url` and waits for the first POST whose path contains `pathPart`, or until the page lands on a
   * sign-in host. Rejects on timeout.
   */
  recordRequest(url: string, pathPart: string, timeoutMs: number): Promise<RecordResult>;
  /** Sends a POST with `fetch` from inside the page, so the page's cookies go with it. */
  fetch(url: string, headers: Record<string, string>, body: string): Promise<FetchResult>;
  /** Sends a GET with `fetch` from inside the page, with no body and no extra header, so the page's cookies go with it. */
  get(url: string, timeoutMs: number): Promise<FetchResult>;
  /** The browser's cookies that would be sent to these URLs (read only, for the session file). */
  cookies(urls: string[]): Promise<BrowserCookie[]>;
  /** Runs a read-only expression in the page and returns its JSON value. */
  evaluate<T = unknown>(expression: string): Promise<T>;
  /** Closes the tab, unless it is the last tab of the browser: that one is left open on about:blank. */
  close(): Promise<void>;
}

export interface DriverConnection {
  /** Opens a new tab of the tool's own. */
  newPage(): Promise<DriverPage>;
  /** Closes the tool's own tabs and drops the connection. Never closes the browser or any other tab. */
  detach(): Promise<void>;
}

export interface BrowserDriver {
  connect(cdpUrl: string, timeoutMs?: number): Promise<DriverConnection>;
}
