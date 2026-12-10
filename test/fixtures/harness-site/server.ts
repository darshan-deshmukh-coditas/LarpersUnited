/**
 * A tiny server for the harness fixture pages (M04.01).
 *
 * Serves every `*.html` file in this folder, plus `/api/fast`, `/api/slow` (400 ms) and
 * `/api/boom` (always 500). Plain `node:http`, so it has no dependencies.
 */
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SLOW_MS = 400;

export interface FixtureServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export async function startFixtureServer(port = 0): Promise<FixtureServer> {
  const server = http.createServer((req, res) => {
    void handle(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const actual = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${String(actual)}`,
    port: actual,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  if (pathname === "/api/fast") return json(res, 200, { ok: true });
  if (pathname === "/api/slow") {
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    return json(res, 200, { ok: true, slow: true });
  }
  if (pathname === "/api/boom") return json(res, 500, { error: "boom" });
  if (pathname === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }

  const name = pathname === "/" ? "clean.html" : pathname.slice(1);
  if (!/^[a-z-]+\.html$/.test(name)) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  try {
    const html = await readFile(path.join(HERE, name));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
}
