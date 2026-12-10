import http from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeRegistry {
  /** Base URL, e.g. http://127.0.0.1:54321 */
  url: string;
  /** Token returned on a good login. */
  token: string;
  /** Paths of the requests received, in order. */
  requests: string[];
  close: () => Promise<void>;
}

/**
 * A local stand-in for the npm registry's login endpoint
 * (`PUT /-/user/org.couchdb.user:<name>`). Good credentials get 201 + a token;
 * anything else gets 401, like the real registry.
 */
export async function startFakeRegistry(user: { name: string; password: string }): Promise<FakeRegistry> {
  const token = "fake-token-0123456789abcdef";
  const requests: string[] = [];

  const server = http.createServer((req, res) => {
    requests.push(`${req.method ?? ""} ${req.url ?? ""}`);
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
    req.on("end", () => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const expectedPath = `/-/user/org.couchdb.user:${encodeURIComponent(user.name)}`;
      if (req.method !== "PUT" || req.url !== expectedPath) {
        send(404, { error: "not found" });
        return;
      }
      let body: { name?: unknown; password?: unknown } = {};
      try {
        body = JSON.parse(raw) as typeof body;
      } catch {
        send(400, { error: "bad json" });
        return;
      }
      if (body.name === user.name && body.password === user.password) {
        send(201, { ok: true, token });
      } else {
        send(401, { error: "bad username/password, access denied" });
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    token,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}
