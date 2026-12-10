import { existsSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * Path of a POSIX bash. On Windows this is Git Bash (found from `git --exec-path`), because
 * the `bash` on PATH may be WSL's, which can't see Windows env vars or paths.
 */
export function bashPath(): string {
  if (process.platform !== "win32") return "bash";
  const execPath = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
  // <git>/mingw64/libexec/git-core -> <git>/bin/bash.exe
  const candidate = path.resolve(execPath, "..", "..", "..", "bin", "bash.exe");
  if (!existsSync(candidate)) throw new Error(`Git Bash not found at ${candidate}`);
  return candidate;
}
