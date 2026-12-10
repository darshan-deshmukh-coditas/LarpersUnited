/**
 * Gitleaks gate (§7b "No passwords or keys in code"): scan the lines the coder added.
 *
 * Each changed file is mirrored into a scratch folder with only its added lines, each at its
 * real line number, so findings cite the right file:line and code already on the base commit
 * is never re-flagged. The gate fails closed when the `gitleaks` binary isn't on PATH
 * (preflight, M14, checks for it).
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Citation } from "../core/schemas.js";
import { relative } from "./exec.js";
import type { Gate } from "./gate.js";

const execFileAsync = promisify(execFile);

interface Finding {
  RuleID: string;
  Description?: string;
  File: string;
  StartLine: number;
}

export interface GitleaksOptions {
  /** The executable. Default `gitleaks` on PATH. */
  bin?: string;
}

/** Is gitleaks callable? */
export async function gitleaksAvailable(bin = "gitleaks"): Promise<boolean> {
  try {
    await execFileAsync(bin, ["version"], { windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export function createGitleaksGate(options: GitleaksOptions = {}): Gate {
  const bin = options.bin ?? "gitleaks";
  return {
    name: "gitleaks",
    async run({ diff }) {
      const added = diff.files.filter((file) => file.status !== "D" && file.added.length > 0);
      if (added.length === 0) {
        return { ok: true, log: "gitleaks: no added lines to scan", evidence: { files: [] } };
      }

      const scratch = mkdtempSync(path.join(os.tmpdir(), "factory-leaks-"));
      try {
        const source = path.join(scratch, "src");
        for (const file of added) {
          const lines: (string | undefined)[] = [];
          for (const line of file.added) lines[line.line - 1] = line.text;
          const full = path.join(source, ...file.path.split("/"));
          mkdirSync(path.dirname(full), { recursive: true });
          writeFileSync(full, Array.from(lines, (text) => text ?? "").join("\n"));
        }

        const report = path.join(scratch, "report.json");
        try {
          await execFileAsync(
            bin,
            [
              "dir",
              source,
              "--report-format",
              "json",
              "--report-path",
              report,
              "--no-banner",
              "--redact",
              "--exit-code",
              "0",
              "--log-level",
              "error",
            ],
            { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
          return {
            ok: false,
            log: missing
              ? `gitleaks: binary "${bin}" not found on PATH; install it (preflight checks this)`
              : `gitleaks: scan failed: ${message}`,
            evidence: { files: [] },
          };
        }

        const findings = existsSync(report) ? (JSON.parse(readFileSync(report, "utf8")) as Finding[]) : [];
        if (findings.length === 0) {
          return {
            ok: true,
            log: `gitleaks: ${String(added.length)} file(s) scanned, no leaks`,
            evidence: { files: [] },
          };
        }
        const citations: Citation[] = findings.map((f) => ({
          file: relative(source, f.File),
          line: f.StartLine,
        }));
        return {
          ok: false,
          log: [
            `gitleaks: ${String(findings.length)} possible secret(s) added`,
            ...findings.map(
              (f, i) =>
                `${citations[i]?.file ?? f.File}:${String(f.StartLine)} ${f.RuleID}${f.Description ? ` (${f.Description})` : ""}`,
            ),
          ].join("\n"),
          evidence: { files: [...new Set(citations.map((c) => c.file))], citations },
        };
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
  };
}

export const gitleaksGate = createGitleaksGate();
