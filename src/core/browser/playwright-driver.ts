import { Worker } from "node:worker_threads";
import type {
  BrowserCookie,
  BrowserDriver,
  DriverConnection,
  DriverPage,
  FetchResult,
  RecordResult,
} from "./driver.ts";

type Reply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

class WorkerRpc {
  readonly #worker: Worker;
  readonly #pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  #next = 1;
  #dead: Error | null = null;

  constructor(worker: Worker) {
    this.#worker = worker;
    worker.on("message", (m: Reply) => {
      const p = this.#pending.get(m.id);
      if (!p) return;
      this.#pending.delete(m.id);
      if (m.ok) p.resolve(m.value);
      else p.reject(new Error(m.error));
    });
    const fail = (e: Error) => {
      this.#dead = e;
      for (const p of this.#pending.values()) p.reject(e);
      this.#pending.clear();
    };
    worker.on("error", (e) => fail(e instanceof Error ? e : new Error(String(e))));
    worker.on("exit", () => fail(new Error("the browser connection ended")));
  }

  call<T>(op: string, ...args: unknown[]): Promise<T> {
    if (this.#dead) return Promise.reject(this.#dead);
    const id = this.#next++;
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.#worker.postMessage({ id, op, args });
    });
  }

  async terminate(): Promise<void> {
    await this.#worker.terminate();
  }
}

class WorkerPage implements DriverPage {
  readonly #rpc: WorkerRpc;
  readonly id: number;
  readonly #onClose: () => void;

  constructor(rpc: WorkerRpc, id: number, onClose: () => void) {
    this.#rpc = rpc;
    this.id = id;
    this.#onClose = onClose;
  }

  goto(url: string, timeoutMs: number): Promise<string> {
    return this.#rpc.call("goto", this.id, url, timeoutMs);
  }
  url(): Promise<string> {
    return this.#rpc.call("url", this.id);
  }
  recordRequest(url: string, pathPart: string, timeoutMs: number): Promise<RecordResult> {
    return this.#rpc.call("record", this.id, url, pathPart, timeoutMs);
  }
  fetch(url: string, headers: Record<string, string>, body: string): Promise<FetchResult> {
    return this.#rpc.call("fetch", this.id, url, headers, body);
  }
  get(url: string, timeoutMs: number): Promise<FetchResult> {
    return this.#rpc.call("get", this.id, url, timeoutMs);
  }
  cookies(urls: string[]): Promise<BrowserCookie[]> {
    return this.#rpc.call("cookies", this.id, urls);
  }
  evaluate<T = unknown>(expression: string): Promise<T> {
    return this.#rpc.call("evaluate", this.id, expression);
  }
  async close(): Promise<void> {
    this.#onClose();
    await this.#rpc.call("closePage", this.id);
  }
}

class WorkerConnection implements DriverConnection {
  readonly #rpc: WorkerRpc;
  readonly #pages = new Set<number>();

  constructor(rpc: WorkerRpc) {
    this.#rpc = rpc;
  }

  async newPage(): Promise<DriverPage> {
    const id = await this.#rpc.call<number>("newPage");
    this.#pages.add(id);
    return new WorkerPage(this.#rpc, id, () => this.#pages.delete(id));
  }

  async detach(): Promise<void> {
    for (const id of [...this.#pages]) {
      this.#pages.delete(id);
      await this.#rpc.call("closePage", id).catch(() => {});
    }
    await this.#rpc.terminate();
  }
}

function workerUrl(): URL {
  const ext = import.meta.url.endsWith(".ts") ? "ts" : "js";
  return new URL(`./playwright-worker.${ext}`, import.meta.url);
}

/** Attaches with `playwright-core` `connectOverCDP`, inside a worker thread that `detach` ends. */
export class PlaywrightDriver implements BrowserDriver {
  async connect(cdpUrl: string, timeoutMs = 15_000): Promise<DriverConnection> {
    const rpc = new WorkerRpc(new Worker(workerUrl()));
    try {
      await rpc.call("connect", cdpUrl, timeoutMs);
    } catch (e) {
      await rpc.terminate();
      throw e;
    }
    return new WorkerConnection(rpc);
  }
}
