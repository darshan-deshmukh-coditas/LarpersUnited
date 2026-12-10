import { mkdir, readFile, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { tmpRepo, type TmpRepo } from "../../test/support/tmp-repo.js";
import { startApp, type RunningApp } from "./app-runner.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "localhost" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      resolve(false);
    });
  });
}

async function sample(): Promise<TmpRepo> {
  const repo = await tmpRepo("sample-app");
  cleanups.push(repo.cleanup);
  return repo;
}

describe("startApp", () => {
  // M04.T01
  it("starts the dev server, answers 200 and frees the port on stop()", async () => {
    const repo = await sample();
    const app = await startApp(repo.dir, { mode: "dev", timeoutMs: 90_000 });
    let stopped = false;
    cleanups.push(async () => {
      if (!stopped) await app.stop();
    });
    expect((await fetch(app.baseUrl)).status).toBe(200);
    const port = Number(new URL(app.baseUrl).port);
    expect(await portOpen(port)).toBe(true);
    await app.stop();
    stopped = true;
    expect(await portOpen(port)).toBe(false);
  }, 120_000);

  it("builds then starts the production server in prod mode, with the API on the same URL", async () => {
    const repo = await sample();
    const logsRoot = path.join(os.tmpdir(), `app-runner-${String(Date.now())}`);
    const app: RunningApp = await startApp(repo.dir, {
      mode: "prod",
      timeoutMs: 120_000,
      runDir: logsRoot,
    });
    cleanups.push(() => app.stop());
    expect((await fetch(app.baseUrl)).status).toBe(200);
    const items = await fetch(`${app.apiUrl}/api/items`);
    expect(items.status).toBe(200);
    const log = await readFile(path.join(logsRoot, "logs", "app-prod.log"), "utf8");
    expect(log).toContain("sample-app listening");
    const port = Number(new URL(app.baseUrl).port);
    await app.stop();
    expect(await portOpen(port)).toBe(false);
  }, 180_000);

  // M04.T02
  it("fails with a clear error and the log tail when the app never answers", async () => {
    const dir = path.join(os.tmpdir(), `app-runner-silent-${String(Date.now())}`);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "package.json"),
      JSON.stringify({
        scripts: { dev: `node -e "console.log('booting but never listening'); setInterval(()=>{},1000)"` },
      }),
    );
    await expect(startApp(dir, { mode: "dev", timeoutMs: 1_500 })).rejects.toThrow(
      /did not answer[\s\S]*booting but never listening/,
    );
  }, 30_000);

  it("fails fast with the log tail when the app exits early", async () => {
    const dir = path.join(os.tmpdir(), `app-runner-crash-${String(Date.now())}`);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "package.json"),
      JSON.stringify({ scripts: { dev: `node -e "console.error('kaboom'); process.exit(3)"` } }),
    );
    const started = Date.now();
    await expect(startApp(dir, { mode: "dev", timeoutMs: 20_000 })).rejects.toThrow(/exited.*kaboom/s);
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 30_000);

  it("masks secrets in the app log", async () => {
    const dir = path.join(os.tmpdir(), `app-runner-mask-${String(Date.now())}`);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "package.json"),
      JSON.stringify({
        scripts: {
          dev: `node -e "const http=require('http');console.log('access_token=supersecretvalue99');http.createServer((q,r)=>r.end('ok')).listen(process.env.PORT)"`,
        },
      }),
    );
    const app = await startApp(dir, { mode: "dev", timeoutMs: 15_000, runDir: dir });
    cleanups.push(() => app.stop());
    await new Promise((resolve) => setTimeout(resolve, 300));
    const log = await readFile(path.join(dir, "logs", "app-dev.log"), "utf8");
    expect(log).not.toContain("supersecretvalue99");
    expect(log).toContain("***");
  }, 30_000);
});
