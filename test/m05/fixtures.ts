/** Start a login fixture app and a stub wired to it (shared by the M05 integration tests). */
import { existsSync } from "node:fs";
import path from "node:path";
import { launchBrowser } from "../../src/harness/browser.js";
import { pickFreePort, startApp, type RunningApp } from "../../src/harness/app-runner.js";
import { startLoginStub, type LoginStub } from "../../src/harness/login-target.js";
import { fixturePath } from "../support/paths.js";

export interface LoginFixture {
  app: RunningApp;
  login: LoginStub;
  stop(): Promise<void>;
}

const NAMES = ["POTATO_CLIENT_ID", "POTATO_CLIENT_SECRET", "POTATO_REDIRECT_URI", "POTATO_BASE_URL"] as const;

export async function startLoginFixture(name: "login-good" | "login-no-state"): Promise<LoginFixture> {
  const dir = fixturePath(name);
  if (!existsSync(path.join(dir, "server.js"))) throw new Error(`Missing fixture ${name}`);
  const port = await pickFreePort();
  const login = await startLoginStub(`http://localhost:${String(port)}`);
  // startApp passes process.env to the app, so set the vars for the spawn and put them back.
  const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  Object.assign(process.env, login.env);
  try {
    const app = await startApp(dir, { mode: "dev", port, timeoutMs: 30_000 });
    return {
      app,
      login,
      stop: async () => {
        await app.stop();
        await login.stub.stop();
      },
    };
  } catch (error) {
    await login.stub.stop();
    throw error;
  } finally {
    for (const n of NAMES) {
      const value = saved[n];
      if (value === undefined) Reflect.deleteProperty(process.env, n);
      else process.env[n] = value;
    }
  }
}

export { launchBrowser };
