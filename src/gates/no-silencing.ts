/**
 * No-silencing gate (§5 guards): a coder may not add `eslint-disable`, `.skip(`, `.only(`,
 * `@ts-ignore` or `@ts-nocheck`. Only additions count: for each file, the gate fails when a
 * pattern appears more often after the change than on the base commit, so moving an existing
 * line is fine.
 */
import type { Citation } from "../core/schemas.js";
import { git } from "../orchestrator/git.js";
import type { Gate } from "./gate.js";

export const SILENCERS: readonly { name: string; pattern: RegExp }[] = [
  { name: "eslint-disable", pattern: /eslint-disable/g },
  { name: ".skip(", pattern: /\.skip\s*\(/g },
  { name: ".only(", pattern: /\.only\s*\(/g },
  { name: "@ts-ignore", pattern: /@ts-ignore/g },
  { name: "@ts-nocheck", pattern: /@ts-nocheck/g },
];

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

export const noSilencingGate: Gate = {
  name: "no-silencing",
  async run({ worktree, diff }) {
    const findings: { citation: Citation; silencer: string; text: string }[] = [];

    for (const file of diff.files) {
      if (file.status === "D") continue;
      const hits = file.added.flatMap((line) =>
        SILENCERS.filter((s) => count(line.text, s.pattern) > 0).map((s) => ({ line, silencer: s })),
      );
      if (hits.length === 0) continue;

      const before =
        file.status === "A"
          ? ""
          : await showOrEmpty(worktree.dir, worktree.startCommit, file.from ?? file.path);
      const after = await git(worktree.dir, ["show", `:${file.path}`]);
      for (const silencer of new Set(hits.map((hit) => hit.silencer))) {
        if (count(after, silencer.pattern) <= count(before, silencer.pattern)) continue;
        for (const hit of hits.filter((h) => h.silencer === silencer)) {
          findings.push({
            citation: { file: file.path, line: hit.line.line },
            silencer: silencer.name,
            text: hit.line.text.trim(),
          });
        }
      }
    }

    if (findings.length === 0) {
      return {
        ok: true,
        log: "no-silencing: no new eslint-disable, .skip, .only, @ts-ignore or @ts-nocheck",
        evidence: { files: [] },
      };
    }
    return {
      ok: false,
      log: [
        `no-silencing: ${String(findings.length)} new silencer(s) added`,
        ...findings.map((f) => `${f.citation.file}:${String(f.citation.line)} ${f.silencer}: ${f.text}`),
      ].join("\n"),
      evidence: {
        files: [...new Set(findings.map((f) => f.citation.file))],
        citations: findings.map((f) => f.citation),
      },
    };
  },
};

async function showOrEmpty(dir: string, commit: string, file: string): Promise<string> {
  try {
    return await git(dir, ["show", `${commit}:${file}`]);
  } catch {
    return "";
  }
}
