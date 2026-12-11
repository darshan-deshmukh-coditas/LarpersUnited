/** A tiny HTTP server for the release tests: `/health` answers `status`, which the test can change. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface HealthServer {
  url: string;
  port: number;
  status: number;
  stop(): Promise<void>;
}

export async function startHealthServer(pages: Record<string, number> = {}): Promise<HealthServer> {
  const state = { status: 200 };
  const server: Server = createServer((req, res) => {
    const code = req.url === "/health" ? state.status : (pages[req.url ?? ""] ?? 404);
    res.writeHead(code, { "content-type": "text/plain" });
    res.end(code === 200 ? "ok" : `status ${String(code)}`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    port,
    get status() {
      return state.status;
    },
    set status(value: number) {
      state.status = value;
    },
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
