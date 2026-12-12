// M14.09 production wiring: the Potato stub the preview needs, the teardown, and the hooks it installs.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../core/config.js";
import { RunStore } from "../core/run-store.js";
import type { RunContext, StationResult } from "../core/station.js";
import type { LoginStub } from "../harness/login-target.js";
import { previewEnv } from "../release/preview.js";
import { EventLog } from "../status/events.js";
import { hooks, resetHooks, stubPack } from "./hooks.js";
import { loadModels } from "../router/models.js";
import { defaultLine, openCodeEnv, previewPotato, withTeardown } from "./line.js";
import type { LineStation } from "./stations.js";

const dirs: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "factory-line-"));
  dirs.push(dir);
  return dir;
};
const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  resetHooks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const configWith = (potato: "auto" | "stub" | "off") => {
  const dir = tmp();
  const file = path.join(dir, "factory.config.yaml");
  writeFileSync(file, `services:\n  potato: ${potato}\n  sunset: off\n`);
  return loadConfig({ configFile: file, envFile: path.join(dir, "missing.env"), env: {} });
};

const fakeStub = (): { stub: LoginStub; stop: ReturnType<typeof vi.fn> } => {
  const stop = vi.fn(() => Promise.resolve());
  return {
    stop,
    stub: {
      stub: { stop } as unknown as LoginStub["stub"],
      env: {
        POTATO_BASE_URL: "http://127.0.0.1:5555",
        POTATO_CLIENT_ID: "stub-id",
        POTATO_CLIENT_SECRET: "stub-secret",
        POTATO_REDIRECT_URI: "http://localhost:4400/auth/callback",
      },
    },
  };
};

describe("previewPotato", () => {
  it("starts nothing when Potato is full or off", async () => {
    const start = vi.fn();
    for (const mode of ["full", "off"] as const) {
      const potato = previewPotato(mode, "http://localhost:4400", start);
      expect(await potato.deps()).toEqual({});
      await potato.stop();
    }
    expect(start).not.toHaveBeenCalled();
  });

  it("starts the stub once in stub mode, hands M12 its settings and stops it", async () => {
    const fake = fakeStub();
    const start = vi.fn(() => Promise.resolve(fake.stub));
    const potato = previewPotato("stub", "http://localhost:4400", start);
    const first = await potato.deps();
    const second = await potato.deps();
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith("http://localhost:4400");
    expect(first).toEqual(second);
    expect(first.potatoStub).toEqual({
      baseUrl: "http://127.0.0.1:5555",
      clientId: "stub-id",
      clientSecret: "stub-secret",
      redirectUri: "http://localhost:4400/auth/callback",
    });
    await potato.stop();
    await potato.stop();
    expect(fake.stop).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed start", async () => {
    const fake = fakeStub();
    const start = vi
      .fn<(url: string) => Promise<LoginStub>>()
      .mockRejectedValueOnce(new Error("port busy"))
      .mockResolvedValueOnce(fake.stub);
    const potato = previewPotato("stub", "http://localhost:4400", start);
    await expect(potato.deps()).rejects.toThrow("port busy");
    expect((await potato.deps()).potatoStub?.clientId).toBe("stub-id");
    await potato.stop();
  });

  it("with the real M05 stub, M12's previewEnv no longer asks a question", async () => {
    const config = configWith("stub");
    const ctx = { config } as RunContext;
    expect(previewEnv(ctx, {}).ok).toBe(false);

    const potato = previewPotato("stub", "http://localhost:4400");
    closers.push(() => potato.stop());
    const deps = await potato.deps();
    const env = previewEnv(ctx, deps);
    expect(env.ok).toBe(true);
    if (!env.ok) return;
    expect(env.env.POTATO_REDIRECT_URI).toBe("http://localhost:4400/auth/callback");
    const discovery = await fetch(`${env.env.POTATO_BASE_URL ?? ""}/.well-known/openid-configuration`);
    expect(discovery.status).toBe(200);

    await potato.stop();
    await expect(fetch(`${env.env.POTATO_BASE_URL ?? ""}/.well-known/jwks.json`)).rejects.toThrow();
  });
});

describe("withTeardown", () => {
  const ctx = {} as RunContext;
  const line = (results: (StationResult | Error)[]): LineStation[] =>
    results.map((r, i) => ({
      name: (["understand", "specify", "watch"] as const)[i] ?? "watch",
      steps: [],
      run: () => (r instanceof Error ? Promise.reject(r) : Promise.resolve(r)),
    }));

  it("runs on a failed station, a throw, and the end of the last station, not on a loop back", async () => {
    const teardown = vi.fn(() => Promise.resolve());
    const [a, b, c] = withTeardown(
      line([{ ok: true }, { ok: false }, { ok: true, next: "build" }]),
      teardown,
    );
    await a?.run(ctx);
    await c?.run(ctx);
    expect(teardown).not.toHaveBeenCalled();
    await b?.run(ctx);
    expect(teardown).toHaveBeenCalledTimes(1);

    const [, , last] = withTeardown(line([{ ok: true }, { ok: true }, { ok: true }]), teardown);
    await last?.run(ctx);
    expect(teardown).toHaveBeenCalledTimes(2);

    const [thrower] = withTeardown(line([new Error("boom"), { ok: true }]), teardown);
    await expect(thrower?.run(ctx)).rejects.toThrow("boom");
    expect(teardown).toHaveBeenCalledTimes(3);
  });

  it("keeps each station's name and steps, and a teardown error does not hide the result", async () => {
    const stations = withTeardown(
      [{ name: "watch", steps: ["watch", "report"], run: () => Promise.resolve({ ok: true, note: "done" }) }],
      () => Promise.reject(new Error("stop failed")),
    );
    expect(stations[0]?.name).toBe("watch");
    expect(stations[0]?.steps).toEqual(["watch", "report"]);
    expect(await stations[0]?.run(ctx)).toEqual({ ok: true, note: "done" });
  });
});

describe("defaultLine", () => {
  it("installs the M10 packer and the M07 replanner in place of the stubs", () => {
    const target = tmp();
    const store = RunStore.create(target);
    const events = EventLog.open(path.join(store.dir, "events.db"));
    closers.push(() => {
      events.close();
    });
    // eslint-disable-next-line @typescript-eslint/unbound-method -- identity check only
    const replanStub = hooks.replan;
    const stations = defaultLine(store, events, configWith("off"));
    expect(stations.map((s) => s.name)).toEqual([
      "understand",
      "specify",
      "plan",
      "build",
      "test",
      "review",
      "deploy",
      "watch",
    ]);
    /* eslint-disable @typescript-eslint/unbound-method -- identity checks only */
    expect(hooks.pack).not.toBe(stubPack);
    expect(hooks.replan).not.toBe(replanStub);
    /* eslint-enable @typescript-eslint/unbound-method */
  });
});

describe("openCodeEnv", () => {
  const env = { NVIDIA_API_KEY: "nv-key", ZAI_API_KEY: "zai-key", OPENAI_API_KEY: "sk-paid" } as never;

  it("never hands the paid OpenAI key to the coder, an agent with a shell", () => {
    const out = openCodeEnv(env, loadModels());
    expect(out["OPENAI_API_KEY"]).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain("sk-paid");
    expect(out["NVIDIA_API_KEY"]).toBe("nv-key");
  });

  it("maps z.ai's key to the name OpenCode reads, and declares the keyed coder providers inline", () => {
    const out = openCodeEnv(env, loadModels());
    expect(out["ZHIPU_API_KEY"]).toBe("zai-key");
    const config = JSON.parse(out["OPENCODE_CONFIG_CONTENT"] ?? "null") as {
      provider: Record<string, unknown>;
      small_model: string;
    };
    expect(Object.keys(config.provider)).toContain("nvidia");
    expect(config.small_model).toMatch(/^opencode\//);
    expect(out["OPENCODE_CONFIG_CONTENT"]).not.toContain("nv-key");
  });
});
