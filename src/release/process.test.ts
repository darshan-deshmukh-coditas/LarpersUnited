// M12.T11: the factory stops only the pid it started (M12.03 process control).
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { pickFreePort } from "../harness/app-runner.js";
import { portFree, PortInUse, startProcess, stopProcess } from "./process.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "factory-process-"));
const SERVER = `node -e "require('http').createServer((q,s)=>s.end('ok')).listen(Number(process.env.PORT))"`;

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const start = (name: string, port: number) =>
  startProcess({
    command: SERVER,
    cwd: dir,
    port,
    pidFile: path.join(dir, `${name}.pid`),
    logFile: path.join(dir, `${name}.log`),
    timeoutMs: 20_000,
  });

describe("M12.T11 process control", () => {
  it("stops the recorded pid and removes the pid file, leaving another process on another port alive", async () => {
    const [portA, portB] = [await pickFreePort(), await pickFreePort()];
    const a = await start("a", portA);
    const b = await start("b", portB);
    try {
      expect(existsSync(a.pidFile)).toBe(true);
      expect(await stopProcess(a.pidFile, portA)).toBe(true);
      expect(existsSync(a.pidFile)).toBe(false);
      expect(await portFree(portA)).toBe(true);
      const res = await fetch(`${b.url}/`);
      expect(await res.text()).toBe("ok");
    } finally {
      await stopProcess(b.pidFile, portB);
    }
  });

  it("refuses to start on a port that is already in use", async () => {
    const port = await pickFreePort();
    const a = await start("busy", port);
    try {
      await expect(start("second", port)).rejects.toBeInstanceOf(PortInUse);
    } finally {
      await stopProcess(a.pidFile, port);
    }
  });

  it("reports false when there is no pid file", async () => {
    expect(await stopProcess(path.join(dir, "none.pid"))).toBe(false);
  });
});
