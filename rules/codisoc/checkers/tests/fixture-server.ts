/** Tiny HTTP servers the probe tests run against: one that follows the rules, one that does not. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Running {
  url: string;
  close(): Promise<void>;
}

export async function serve(
  handler: (req: IncomingMessage, res: ServerResponse, body: Buffer) => void,
): Promise<Running> {
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= 1024 * 1024 * 4) chunks.push(chunk);
    });
    req.on("end", () => {
      handler(req, res, Buffer.concat(chunks));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

export const send = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): true => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
  return true;
};

/** Two users, A and B, and A's risk number 42. */
export const TOKENS = { a: "token-a", b: "token-b" } as const;
const userOf = (req: IncomingMessage): "a" | "b" | undefined => {
  const token = req.headers.authorization?.replace(/^Bearer /, "");
  return token === TOKENS.a ? "a" : token === TOKENS.b ? "b" : undefined;
};

/** `GET /risks/42` checks ownership when `checksOwner`. */
export const risksServer = (checksOwner: boolean): Promise<Running> =>
  serve((req, res) => {
    const user = userOf(req);
    if (user === undefined) return send(res, 401, { error: "no token" });
    if (req.url === "/risks/42") {
      if (checksOwner && user !== "a") return send(res, 404, { error: "not found" });
      return send(res, 200, { id: 42, owner: "a" });
    }
    return send(res, 404, { error: "not found" });
  });

/** Helmet-like headers, clean 404s, a page size limit, a body limit and an auth rate limit. */
export const hardenedServer = (): Promise<Running> => {
  let attempts = 0;
  return serve((req, res, body) => {
    const safe = { "x-content-type-options": "nosniff", "strict-transport-security": "max-age=15552000" };
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/health") return send(res, 200, { ok: true }, safe);
    if (url.pathname === "/risks") {
      return Number(url.searchParams.get("limit") ?? "10") > 100
        ? send(res, 400, { error: "limit too large" }, safe)
        : send(res, 200, [], safe);
    }
    if (url.pathname === "/risks/new" && req.method === "POST") {
      return body.length > 1024 * 100
        ? send(res, 413, { error: "too large" }, safe)
        : send(res, 201, {}, safe);
    }
    if (url.pathname === "/login" && req.method === "POST") {
      attempts += 1;
      return attempts > 10
        ? send(res, 429, { error: "slow down" }, safe)
        : send(res, 401, { error: "bad login" }, safe);
    }
    return send(res, 404, { error: "not found" }, safe);
  });
};

/** No helmet, `x-powered-by`, stack traces, no limits. */
export const sloppyServer = (): Promise<Running> =>
  serve((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const loud = { "x-powered-by": "Express" };
    if (url.pathname === "/health") return send(res, 200, { ok: true }, loud);
    if (url.pathname === "/risks") return send(res, 200, new Array(10).fill({}), loud);
    if (url.pathname === "/risks/new") return send(res, 201, {}, loud);
    if (url.pathname === "/login") return send(res, 401, { error: "bad login" }, loud);
    return send(
      res,
      500,
      {
        error: "boom",
        stack:
          "Error: boom\n    at handler (/app/src/routes.ts:10:5)\n    at /app/node_modules/express/lib/router.js:1:1",
      },
      loud,
    );
  });
