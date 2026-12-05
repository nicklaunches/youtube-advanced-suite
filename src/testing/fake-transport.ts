import type { Transport, TransportResponse } from "../core/query/transport.ts";
import type { FakeStudio } from "./fake-studio.ts";

export type FakeHandler = (path: string, body: unknown, call: number) => TransportResponse | Promise<TransportResponse>;

/** A Transport that answers from a function, records every call, and can be told to drop or fail calls. */
export class FakeTransport implements Transport {
  readonly calls: { path: string; body: unknown }[] = [];
  readonly #handler: FakeHandler;

  constructor(handler: FakeHandler) {
    this.#handler = handler;
  }

  static fromStudio(studio: FakeStudio): FakeTransport {
    return new FakeTransport((path, body) => studio.handle(path, body));
  }

  /** Answers the calls in order with the given responses; an Error entry makes that call reject (no answer). */
  static scripted(responses: (TransportResponse | Error)[]): FakeTransport {
    return new FakeTransport((_path, _body, call) => {
      const r = responses[call];
      if (!r) throw new Error(`no scripted response for call ${call}`);
      if (r instanceof Error) throw r;
      return r;
    });
  }

  async post(path: string, body: unknown, options: { signal?: AbortSignal } = {}): Promise<TransportResponse> {
    options.signal?.throwIfAborted();
    const call = this.calls.length;
    this.calls.push({ path, body: structuredClone(body) });
    return this.#handler(path, body, call);
  }
}
