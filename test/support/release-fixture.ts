/**
 * A run on a temp copy of the sample app, set up for the release stations (M12): a `baseline.json`,
 * the trail files, a free preview port and a temp release root.
 *
 * `RUN_REPORT.md` is written as a placeholder: M13 owns the real writer, and the merge gate only
 * checks that the file exists (the stub M12 is built against).
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Config, FactoryConfig } from "../../src/core/config.js";
import type { Card } from "../../src/core/schemas.js";
import type { RunContext } from "../../src/core/station.js";
import { emptyBaseline } from "../../src/gates/baseline-schema.js";
import { pickFreePort } from "../../src/harness/app-runner.js";
import { git } from "../../src/orchestrator/git.js";
import { stopPreview } from "../../src/release/preview.js";
import { COST_FILE } from "../../src/router/usage.js";
import { managerFixture, type ManagerFixture, type ManagerOptions } from "./manager-fixture.js";
import { makeCard } from "./gate-fixture.js";

export interface ReleaseFixture extends ManagerFixture {
  /** Release worktrees go here. */
  root: string;
  port: number;
  /** A context whose `release` config is changed by `overrides`. */
  withRelease(overrides: Partial<FactoryConfig["release"]>): RunContext;
  /** Commit on the run branch `factory/<runId>` as card `cardId` (or a plain message). */
  commit(files: Record<string, string>, message: string): Promise<string>;
  /** A fixer that turns each failure into one fix card and records what it saw. */
  fixer: {
    seen: { testName: string; message: string }[];
    fromFailures(f: readonly { testName: string; message: string }[]): Promise<Card[]>;
  };
}

const IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@t"];

export async function releaseFixture(options: ManagerOptions = {}): Promise<ReleaseFixture> {
  const fx = await managerFixture({ services: { potato: "off", sunset: "off" }, ...options });
  const root = mkdtempSync(path.join(os.tmpdir(), "factory-release-"));
  const port = await pickFreePort();

  fx.store.writeText(
    "baseline.json",
    JSON.stringify({ ...emptyBaseline(fx.repo.sha), testCount: 2, passing: 2 }),
  );
  fx.store.writeText(COST_FILE, "");
  fx.store.writeText("RUN_REPORT.md", "# Run report\n\n(placeholder until M13)\n");
  await git(fx.repo.dir, ["branch", `factory/${fx.store.runId}`, fx.repo.sha]);

  const withRelease = (overrides: Partial<FactoryConfig["release"]>): RunContext => {
    const config: Config = {
      ...fx.ctx.config,
      factory: {
        ...fx.ctx.config.factory,
        release: {
          ...fx.ctx.config.factory.release,
          previewPort: port,
          startTimeoutSeconds: 180,
          ...overrides,
        },
      },
    };
    return { ...fx.ctx, config };
  };

  const seen: { testName: string; message: string }[] = [];
  let fixes = 0;
  const fixer = {
    seen,
    fromFailures(failures: readonly { testName: string; message: string }[]): Promise<Card[]> {
      seen.push(...failures);
      return Promise.resolve(
        failures.map(() => makeCard({ id: `FIX-${String(++fixes)}`, title: "fix the release", kind: "fix" })),
      );
    },
  };

  return {
    ...fx,
    root,
    port,
    withRelease,
    fixer,
    async commit(files, message) {
      const branch = `factory/${fx.store.runId}`;
      await git(fx.repo.dir, ["checkout", "-q", branch]);
      const { writeFileSync, mkdirSync } = await import("node:fs");
      for (const [file, text] of Object.entries(files)) {
        const full = path.join(fx.repo.dir, file);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, text);
      }
      await git(fx.repo.dir, ["add", "-A"]);
      await git(fx.repo.dir, [...IDENTITY, "commit", "-q", "--allow-empty", "-m", message]);
      const sha = (await git(fx.repo.dir, ["rev-parse", "HEAD"])).trim();
      await git(fx.repo.dir, ["checkout", "-q", "main"]);
      return sha;
    },
    async cleanup() {
      await stopPreview(withRelease({})).catch(() => undefined);
      await fx.cleanup();
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
