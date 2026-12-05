import type { Transport, TransportResponse } from "../query/transport.ts";

export class RequestCapError extends Error {
  override name = "RequestCapError";
}

export interface PacingOptions {
  /** Hard cap on requests sent through this transport. */
  maxRequests: number;
  /** Least time between the starts of two requests, in milliseconds. */
  delayMs: number;
  /** A random extra of up to this many milliseconds on top of each delay. */
  jitterMs: number;
  /** Called once when the cap is reached, before the request that would exceed it is refused. */
  onCap?: () => void;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

/**
 * Wraps a Transport with a jittered gap between request starts (shared by every caller, so concurrency never makes it
 * faster) and a hard cap on the number of requests. A request over the cap is refused without being sent.
 */
export class PacedTransport implements Transport {
  readonly #inner: Transport;
  readonly #opts: PacingOptions;
  #nextAt = 0;
  #sent = 0;
  #capped = false;

  constructor(inner: Transport, options: PacingOptions) {
    this.#inner = inner;
    this.#opts = options;
  }

  get sent(): number {
    return this.#sent;
  }

  get capped(): boolean {
    return this.#capped;
  }

  async post(path: string, body: unknown, options: { signal?: AbortSignal } = {}): Promise<TransportResponse> {
    options.signal?.throwIfAborted();
    if (this.#sent >= this.#opts.maxRequests) {
      if (!this.#capped) {
        this.#capped = true;
        this.#opts.onCap?.();
      }
      throw new RequestCapError(`request cap of ${this.#opts.maxRequests} reached`);
    }
    this.#sent++;
    const now = (this.#opts.now ?? Date.now)();
    const startAt = Math.max(now, this.#nextAt);
    const gap = this.#opts.delayMs + Math.round((this.#opts.random ?? Math.random)() * this.#opts.jitterMs);
    this.#nextAt = startAt + gap;
    if (startAt > now) await (this.#opts.sleep ?? defaultSleep)(startAt - now);
    if (options.signal?.aborted) {
      this.#sent--;
      options.signal.throwIfAborted();
    }
    return await this.#inner.post(path, body, options);
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
