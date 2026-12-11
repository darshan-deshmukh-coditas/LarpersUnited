/**
 * The `docker` release target (M12.08, spec §8 Deploy).
 *
 * The registry password goes in as a BuildKit secret (`--secret id=npm,env=NPM_THERIXAI_PASSWORD`),
 * read from the docker CLI's own env. It is never a `--build-arg` or an image env var, so it never
 * lands in an image layer. With Sunset off the build needs no registry, so no secret is passed.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { SunsetMode } from "../core/services.js";

const execFileAsync = promisify(execFile);

export const NPM_SECRET_ID = "npm";
export const NPM_SECRET_ENV = "NPM_THERIXAI_PASSWORD";

export interface DockerBuildOptions {
  /** Build context (the release worktree). */
  dir: string;
  tag: string;
  sunset: SunsetMode;
  /** Default `<dir>/Dockerfile`. */
  file?: string;
}

/** The `docker build` arguments. The password itself is never in them. */
export function dockerBuildArgs(options: DockerBuildOptions): string[] {
  return [
    "build",
    "--tag",
    options.tag,
    ...(options.file === undefined ? [] : ["--file", options.file]),
    ...(options.sunset === "on" ? ["--secret", `id=${NPM_SECRET_ID},env=${NPM_SECRET_ENV}`] : []),
    options.dir,
  ];
}

/** The env the docker CLI runs with: the password only when Sunset is on, and only for the CLI. */
export function dockerBuildEnv(
  sunset: SunsetMode,
  password: string | undefined,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries({ ...base, DOCKER_BUILDKIT: "1" }).filter(([name]) => name !== NPM_SECRET_ENV),
  );
  if (sunset === "on") {
    if (password === undefined) throw new Error(`Sunset is on but ${NPM_SECRET_ENV} is not set.`);
    env[NPM_SECRET_ENV] = password;
  }
  return env;
}

export async function dockerBuild(
  options: DockerBuildOptions & { password?: string | undefined },
): Promise<string> {
  const { stdout, stderr } = await execFileAsync("docker", dockerBuildArgs(options), {
    env: dockerBuildEnv(options.sunset, options.password),
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return `${stdout}${stderr}`;
}

/** `docker run` for the preview: the container is named so `stop` can remove it. */
export function dockerRunCommand(
  tag: string,
  port: number,
  container: string,
  env: Record<string, string>,
): string {
  const flags = Object.keys(env)
    .map((name) => `-e ${name}`)
    .join(" ");
  return `docker run --rm --init --name ${container} -p ${String(port)}:${String(port)} -e PORT ${flags} ${tag}`
    .replace(/\s+/g, " ")
    .trim();
}

export async function dockerRemove(container: string): Promise<void> {
  await execFileAsync("docker", ["rm", "-f", container], { windowsHide: true }).catch(() => undefined);
}

/** Is a docker daemon reachable? */
export async function dockerAvailable(): Promise<boolean> {
  try {
    await execFileAsync("docker", ["info", "--format", "{{.ServerVersion}}"], {
      windowsHide: true,
      timeout: 15_000,
    });
    return true;
  } catch {
    return false;
  }
}
