import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createAdaptorServer } from "@hono/node-server";
import { type AppOptions, createApp } from "./app.ts";
import { LOOPBACK } from "./security.ts";

export const DEFAULT_PORT = 4319;

export interface StartOptions extends Omit<AppOptions, "port"> {
  /** Port to try first. 0 lets the system pick. Default 4319. */
  port?: number;
  /** Fail instead of falling back to a free port when the port is taken. */
  strictPort?: boolean;
}

export interface RunningServer {
  url: string;
  port: number;
  /** The address the socket is bound to; always the loopback address. */
  address: string;
  /** True when the requested port was taken and the system picked another one. */
  fellBack: boolean;
  requestedPort: number;
  close(): Promise<void>;
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error) => {
      server.off("listening", onListening);
      reject(e);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve((server.address() as AddressInfo).port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ port, host: LOOPBACK, exclusive: true });
  });
}

/** Starts the API and dashboard on 127.0.0.1. There is deliberately no option for another address. */
export async function startServer(options: StartOptions): Promise<RunningServer> {
  let port = 0;
  const app = createApp({ ...options, port: () => port });
  const server = createAdaptorServer({ fetch: app.fetch }) as Server;
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  const requestedPort = options.port ?? DEFAULT_PORT;
  let fellBack = false;
  try {
    port = await listen(server, requestedPort);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE" || options.strictPort) throw e;
    port = await listen(server, 0);
    fellBack = true;
  }
  const address = (server.address() as AddressInfo).address;
  return {
    url: `http://${LOOPBACK}:${port}/`,
    port,
    address,
    fellBack,
    requestedPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
