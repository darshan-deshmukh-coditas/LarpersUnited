import { defineConfig } from "vitest/config";

const exclude = ["**/node_modules/**", "dist/**", "var/**", "test/fixtures/**"];

/** Heavy tests: real browsers, app servers, docker, deploys. Run one file at a time (ports, CPU). */
const slow = [
  "src/harness/**/*.test.ts",
  "src/gates/baseline.test.ts",
  "src/gates/run-checks.test.ts",
  "src/release/deploy.test.ts",
  "src/release/docker.test.ts",
  "src/release/rollback.test.ts",
  "rules/codisoc/checkers/tests/msw-states.test.ts",
  "test/e2e/**/*.test.ts",
  "test/m05/**/*.test.ts",
  "test/m06/**/*.test.ts",
  "test/m08/red-green.test.ts",
];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "default",
          include: ["src/**/*.test.ts", "test/**/*.test.ts", "scripts/**/*.test.ts", "rules/**/*.test.ts"],
          exclude: [...exclude, ...slow, "**/*.live.test.ts"],
          testTimeout: 30_000,
          hookTimeout: 300_000,
          maxWorkers: 3,
        },
      },
      {
        test: {
          name: "slow",
          include: slow,
          exclude: [...exclude, "**/*.live.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 300_000,
          fileParallelism: false,
        },
      },
      {
        test: {
          name: "live",
          include: ["test/**/*.live.test.ts", "src/**/*.live.test.ts"],
          exclude,
          testTimeout: 300_000,
        },
      },
    ],
  },
});
