// M12.T15, M12.T17: the Docker adapter passes the registry password only as a BuildKit secret (spec §8).
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../../test/support/paths.js";
import { dockerAvailable, dockerBuild, dockerBuildArgs, dockerBuildEnv, dockerRunCommand } from "./docker.js";

const execFileAsync = promisify(execFile);
const PASSWORD = "fixture-registry-pass-9f3k2";

describe("M12.T15 build command", () => {
  it("passes --secret id=npm and never a build arg with the password", () => {
    const args = dockerBuildArgs({ dir: "/w", tag: "app:1", sunset: "on" });
    expect(args).toContain("--secret");
    expect(args).toContain("id=npm,env=NPM_THERIXAI_PASSWORD");
    expect(args).not.toContain("--build-arg");
    expect(args.join(" ")).not.toContain(PASSWORD);
  });

  it("gives the password to the docker CLI only through its env", () => {
    const env = dockerBuildEnv("on", PASSWORD, {});
    expect(env.NPM_THERIXAI_PASSWORD).toBe(PASSWORD);
    expect(() => dockerBuildEnv("on", undefined, {})).toThrow(/NPM_THERIXAI_PASSWORD/);
  });
});

describe("M12.T17 services off", () => {
  it("with sunset off, builds with no registry secret and drops an inherited password", () => {
    expect(dockerBuildArgs({ dir: "/w", tag: "app:1", sunset: "off" })).not.toContain("--secret");
    expect(
      dockerBuildEnv("off", PASSWORD, { NPM_THERIXAI_PASSWORD: PASSWORD }).NPM_THERIXAI_PASSWORD,
    ).toBeUndefined();
  });

  it("passes only the env names it is given to docker run (none with potato off), never values", () => {
    expect(dockerRunCommand("app:1", 4400, "c", {})).toBe(
      "docker run --rm --init --name c -p 4400:4400 -e PORT app:1",
    );
    const withPotato = dockerRunCommand("app:1", 4400, "c", { POTATO_CLIENT_SECRET: "s3cr3t-value" });
    expect(withPotato).toContain("-e POTATO_CLIENT_SECRET");
    expect(withPotato).not.toContain("s3cr3t-value");
  });
});

const docker = await dockerAvailable();

describe.skipIf(!docker)("M12.T15 image (needs a running Docker daemon)", () => {
  it("leaves the password out of docker history and the image env", { timeout: 300_000 }, async () => {
    const tag = `factory-m12-secret-test:${String(process.pid)}`;
    const dir = path.join(REPO_ROOT, "test", "fixtures", "docker");
    try {
      await dockerBuild({ dir, tag, sunset: "on", password: PASSWORD });
      const history = await execFileAsync("docker", ["history", "--no-trunc", tag]);
      const inspect = await execFileAsync("docker", ["inspect", "--format", "{{json .Config.Env}}", tag]);
      expect(history.stdout).not.toContain(PASSWORD);
      expect(inspect.stdout).not.toContain(PASSWORD);
    } finally {
      await execFileAsync("docker", ["rmi", "-f", tag]).catch(() => undefined);
    }
  });
});
