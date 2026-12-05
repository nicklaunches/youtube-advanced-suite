import { rawRowCount } from "../parsers/table.ts";
import { type Batch, type BatchOptions, planBatches } from "./batch.ts";
import { compileRequest, LOOKUP_SUFFIX, type Lookup, type QuerySpec } from "./builder.ts";
import { errorMessage, invalidNodeIndexes } from "./errors.ts";
import { JOIN_PATH, type Transport } from "./transport.ts";
import type { JoinRequestBody, JoinResponse, WireNodeResult } from "./types.ts";

/**
 * - `ok`: a table with at least one row.
 * - `empty`: a valid table with no rows.
 * - `invalid`: Studio refused the node itself (unknown name, invalid combination), or the catalog ruled it out.
 * - `failed`: anything else (transport error, HTTP error, a failure code other than INVALID_ARGUMENT, a missing result).
 */
export type NodeStatus = "ok" | "empty" | "invalid" | "failed";

export interface NodeError {
  /** e.g. `incompatible`, `unknown_enum`, `invalid_argument`, `http_429`, `transport_error`, `signed_out`, `aborted`. */
  code: string;
  message: string;
}

export interface NodeOutcome {
  id: string;
  spec: QuerySpec;
  status: NodeStatus;
  /** The main node's result value as Studio sent it (`resultTable` or `failure`). */
  result?: WireNodeResult["value"];
  /** Side tables by lookup name, as Studio sent them. */
  lookups: Partial<Record<Lookup, unknown>>;
  error?: NodeError;
  /** How many requests carried this spec. Zero when it was refused before sending. */
  attempts: number;
  /** Sequence number of the exchange that settled the outcome. */
  exchange?: number;
}

/** One request and its answer. Hand it to storage as the raw payload. */
export interface JoinExchange {
  seq: number;
  path: string;
  request: JoinRequestBody;
  /** The spec behind each main node key of the request. */
  nodes: { key: string; id: string; period?: string }[];
  /** HTTP status, or 0 when no answer arrived. */
  status: number;
  response: unknown;
  error?: string;
  startedAt: string;
  ms: number;
}

export interface JoinClientOptions extends BatchOptions {
  transport: Transport;
  /** Requests in flight at once. Default 2. */
  concurrency?: number;
  /** Retries of a request that got HTTP 429, a 5xx or no answer. Default 2. */
  transientRetries?: number;
  /** First backoff delay in milliseconds, doubled per retry. Default 1000. */
  backoffMs?: number;
  /** Called after every request, before its outcomes are settled. Awaited. */
  onExchange?: (exchange: JoinExchange) => void | Promise<void>;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

const TRANSIENT = new Set([0, 429, 500, 502, 503, 504]);
const AUTH = new Set([401, 403]);

/**
 * Runs query specs against Studio's join endpoint: plans batches from the catalog, sends them, and when Studio fails a
 * whole batch because one node is invalid, retries the nodes one by one so each gets its own outcome.
 */
export class JoinClient {
  readonly #opts: JoinClientOptions;
  #seq = 0;
  #signedOut = false;

  constructor(options: JoinClientOptions) {
    this.#opts = options;
  }

  /** Outcomes in the order of `specs`. Never throws for Studio-side problems; they become `failed` or `invalid`. */
  async run(specs: readonly QuerySpec[]): Promise<NodeOutcome[]> {
    const plan = planBatches(specs, this.#opts);
    const outcomes = new Map<string, NodeOutcome>();
    for (const r of plan.rejected) {
      outcomes.set(r.spec.id, {
        id: r.spec.id,
        spec: r.spec,
        status: "invalid",
        lookups: {},
        attempts: 0,
        error: { code: r.status === "invalid" ? "incompatible" : "unverified", message: r.reasons.join("; ") },
      });
    }
    const queue = [...plan.batches];
    const worker = async () => {
      for (let b = queue.shift(); b; b = queue.shift()) await this.#runBatch(b, outcomes);
    };
    await Promise.all(Array.from({ length: Math.max(1, this.#opts.concurrency ?? 2) }, worker));
    return specs.map((s) => outcomes.get(s.id) as NodeOutcome);
  }

  async #runBatch(batch: Batch, outcomes: Map<string, NodeOutcome>): Promise<void> {
    const pending = [batch.specs];
    for (let specs = pending.shift(); specs; specs = pending.shift()) {
      if (!specs.length) continue;
      const settled = await this.#send(specs, outcomes);
      if (settled.retryAlone.length) for (const s of settled.retryAlone) pending.push([s]);
      if (settled.retryTogether.length) pending.push(settled.retryTogether);
    }
  }

  async #send(
    specs: QuerySpec[],
    outcomes: Map<string, NodeOutcome>,
  ): Promise<{ retryAlone: QuerySpec[]; retryTogether: QuerySpec[] }> {
    const none = { retryAlone: [], retryTogether: [] };
    const fail = (list: QuerySpec[], code: string, message: string, exchange?: number) => {
      for (const s of list) settle(outcomes, s, { status: "failed", error: { code, message }, exchange });
    };
    if (this.#signedOut) {
      fail(specs, "signed_out", "an earlier request was refused as signed out");
      return none;
    }
    if (this.#opts.signal?.aborted) {
      fail(specs, "aborted", "the run was aborted");
      return none;
    }
    for (const s of specs) bump(outcomes, s);
    const { body, keys } = compileRequest(specs);
    const retries = this.#opts.transientRetries ?? 2;
    let ex: JoinExchange | undefined;
    for (let attempt = 0; ; attempt++) {
      ex = await this.#exchange(body, keys, specs);
      if (!TRANSIENT.has(ex.status) || attempt >= retries || this.#opts.signal?.aborted) break;
      await (this.#opts.sleep ?? defaultSleep)((this.#opts.backoffMs ?? 1000) * 2 ** attempt);
    }
    const seq = ex.seq;
    if (ex.status === 0) {
      fail(specs, this.#opts.signal?.aborted ? "aborted" : "transport_error", ex.error ?? "no answer", seq);
      return none;
    }
    if (AUTH.has(ex.status)) {
      this.#signedOut = true;
      fail(specs, "signed_out", `HTTP ${ex.status}`, seq);
      return none;
    }
    if (ex.status === 400) {
      const bad = invalidNodeIndexes(ex.response);
      if (bad.size) {
        const badKeys = new Set([...bad.keys()].map((i) => body.nodes[i]?.key.split("_")[0]));
        const rest: QuerySpec[] = [];
        const plain: QuerySpec[] = [];
        specs.forEach((s, i) => {
          const prefix = keys[i]?.split("_")[0];
          if (!badKeys.has(prefix)) {
            rest.push(s);
            return;
          }
          const ownBad = [...bad.keys()].map((n) => body.nodes[n]?.key ?? "").filter((k) => k.split("_")[0] === prefix);
          if (canDropKindMask(s) && ownBad.every((k) => k === `${keys[i]}${LOOKUP_SUFFIX.videos}`)) {
            plain.push({ ...s, plainVideoMask: true });
            return;
          }
          const msgs = [...bad.entries()]
            .filter(([n]) => body.nodes[n]?.key.split("_")[0] === prefix)
            .flatMap(([, m]) => m);
          settle(outcomes, s, {
            status: "invalid",
            error: { code: "unknown_enum", message: msgs.join("\n") },
            exchange: seq,
          });
        });
        return { retryAlone: plain, retryTogether: rest };
      }
      if (specs.length > 1) return { retryAlone: specs, retryTogether: [] };
      const s = specs[0] as QuerySpec;
      if (canDropKindMask(s)) return { retryAlone: [{ ...s, plainVideoMask: true }], retryTogether: [] };
      settle(outcomes, s, {
        status: "invalid",
        error: { code: "invalid_argument", message: errorMessage(ex.response) || "HTTP 400" },
        exchange: seq,
      });
      return none;
    }
    if (ex.status !== 200) {
      fail(specs, `http_${ex.status}`, errorMessage(ex.response) || `HTTP ${ex.status}`, seq);
      return none;
    }
    const results = new Map<string, WireNodeResult>();
    for (const r of (ex.response as JoinResponse | undefined)?.results ?? []) if (r?.key) results.set(r.key, r);
    const retryAlone: QuerySpec[] = [];
    specs.forEach((s, i) => {
      const key = keys[i] as string;
      const main = results.get(key);
      const lookups: Partial<Record<Lookup, unknown>> = {};
      for (const [name, suffix] of Object.entries(LOOKUP_SUFFIX) as [Lookup, string][]) {
        const r = results.get(key + suffix);
        if (r?.value) lookups[name] = r.value;
      }
      if (!main?.value) {
        settle(outcomes, s, {
          status: "failed",
          error: { code: "missing_result", message: `no result for ${key}` },
          exchange: seq,
        });
        return;
      }
      if (main.value.resultTable) {
        const rows = rawRowCount(main.value.resultTable);
        settle(outcomes, s, { status: rows > 0 ? "ok" : "empty", result: main.value, lookups, exchange: seq });
        return;
      }
      const code = main.value.failure?.errorCode ?? "unknown_failure";
      if (code === "INVALID_ARGUMENT" && specs.length > 1) {
        retryAlone.push(s);
        return;
      }
      settle(outcomes, s, {
        status: code === "INVALID_ARGUMENT" ? "invalid" : "failed",
        result: main.value,
        error: { code: code === "INVALID_ARGUMENT" ? "invalid_argument" : code.toLowerCase(), message: code },
        exchange: seq,
      });
    });
    return { retryAlone, retryTogether: [] };
  }

  async #exchange(body: JoinRequestBody, keys: string[], specs: QuerySpec[]): Promise<JoinExchange> {
    const seq = ++this.#seq;
    const started = (this.#opts.now ?? (() => new Date()))();
    const t0 = performance.now();
    const nodes = specs.map((s, i) => ({
      key: keys[i] as string,
      id: s.id,
      ...(s.period ? { period: s.period } : {}),
    }));
    let ex: JoinExchange;
    try {
      const res = await this.#opts.transport.post(
        JOIN_PATH,
        body,
        this.#opts.signal ? { signal: this.#opts.signal } : {},
      );
      ex = {
        seq,
        path: JOIN_PATH,
        request: body,
        nodes,
        status: res.status,
        response: res.json,
        startedAt: started.toISOString(),
        ms: 0,
      };
    } catch (e) {
      ex = {
        seq,
        path: JOIN_PATH,
        request: body,
        nodes,
        status: 0,
        response: undefined,
        error: String(e),
        startedAt: started.toISOString(),
        ms: 0,
      };
    }
    ex.ms = Math.round(performance.now() - t0);
    await this.#opts.onExchange?.(ex);
    return ex;
  }
}

/** A spec whose video list asks for the kind fields, which Studio may refuse: it is asked once more without them. */
const canDropKindMask = (s: QuerySpec) => !s.plainVideoMask && (s.lookups ?? []).includes("videos");

function bump(outcomes: Map<string, NodeOutcome>, spec: QuerySpec): void {
  const o = outcomes.get(spec.id);
  if (o) o.attempts++;
  else outcomes.set(spec.id, { id: spec.id, spec, status: "failed", lookups: {}, attempts: 1 });
}

function settle(
  outcomes: Map<string, NodeOutcome>,
  spec: QuerySpec,
  patch: Partial<Omit<NodeOutcome, "id" | "spec" | "attempts">> & { status: NodeStatus },
): void {
  const o = outcomes.get(spec.id) ?? { id: spec.id, spec, status: patch.status, lookups: {}, attempts: 0 };
  o.status = patch.status;
  o.lookups = patch.lookups ?? {};
  if (patch.result !== undefined) o.result = patch.result;
  else delete o.result;
  if (patch.error) o.error = patch.error;
  else delete o.error;
  if (patch.exchange !== undefined) o.exchange = patch.exchange;
  outcomes.set(spec.id, o);
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
