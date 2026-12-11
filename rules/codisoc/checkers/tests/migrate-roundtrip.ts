/**
 * The migration round trip (M09.10, spec §7e gap 3): `migrate`, then `undo:all`, then `migrate` again
 * must pass on a clean database. The integration station runs it with the target's own commands
 * when a card changed a migration.
 */
import { spawn } from "node:child_process";
import type { ProbeResult } from "./bola.js";

export interface RoundTripTarget {
  /** The backend folder. */
  cwd: string;
  /** Default `npx sequelize-cli db:migrate`. */
  migrate?: string;
  /** Default `npx sequelize-cli db:migrate:undo:all`. */
  undoAll?: string;
  env?: NodeJS.ProcessEnv;
  /** Per command. Default 2 minutes. */
  timeoutMs?: number;
}

interface Step {
  label: string;
  command: string;
}

function exec(command: string, target: RoundTripTarget): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd: target.cwd,
      env: { ...process.env, ...target.env },
      shell: true,
      windowsHide: true,
    });
    let output = "";
    const keep = (chunk: Buffer): void => {
      output = (output + chunk.toString()).slice(-4000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => {
      output += "\n(timed out)";
      child.kill();
    }, target.timeoutMs ?? 120_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, output });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: 1, output: error.message });
    });
  });
}

export async function probeMigrateRoundTrip(target: RoundTripTarget): Promise<ProbeResult> {
  const migrate = target.migrate ?? "npx sequelize-cli db:migrate";
  const undoAll = target.undoAll ?? "npx sequelize-cli db:migrate:undo:all";
  const steps: Step[] = [
    { label: "migrate", command: migrate },
    { label: "undo:all", command: undoAll },
    { label: "migrate again", command: migrate },
  ];
  for (const step of steps) {
    const { code, output } = await exec(step.command, target);
    if (code !== 0) {
      return {
        ok: false,
        message: `Migration round trip failed at "${step.label}" (${step.command}, exit ${String(code)}): ${output.trim().split("\n").slice(-3).join(" | ")}. Fix the migration's down() so undo:all and a second migrate work.`,
      };
    }
  }
  return { ok: true, message: "Migration round trip passed: migrate, undo:all, migrate." };
}
