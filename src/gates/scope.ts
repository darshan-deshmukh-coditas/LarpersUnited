/**
 * Write-scope gate (§2 station 4): every changed path must be in `card.allowedFiles`,
 * as an exact path or a glob. Renames are checked on both sides.
 */
import type { Gate } from "./gate.js";
import { matcher } from "./paths.js";

export const scopeGate: Gate = {
  name: "scope",
  run({ card, diff }) {
    const allowed = matcher(card.allowedFiles);
    const outside = diff.files
      .flatMap((file) => (file.from === undefined ? [file.path] : [file.path, file.from]))
      .filter((file) => !allowed(file));
    const unique = [...new Set(outside)];
    if (unique.length === 0) {
      return Promise.resolve({
        ok: true,
        log: `scope: ${String(diff.files.length)} changed file(s), all inside allowedFiles`,
        evidence: { files: diff.files.map((file) => file.path) },
      });
    }
    return Promise.resolve({
      ok: false,
      log: [
        `scope: ${String(unique.length)} file(s) changed outside the card's allowedFiles: ${unique.join(", ")}`,
        `allowedFiles: ${card.allowedFiles.join(", ")}`,
      ].join("\n"),
      evidence: { files: unique },
    });
  },
};
