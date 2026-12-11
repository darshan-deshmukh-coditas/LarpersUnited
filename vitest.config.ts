import { defineConfig } from "vitest/config";

const exclude = ["**/node_modules/**", "dist/**", "var/**", "test/fixtures/**"];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "default",
          include: ["src/**/*.test.ts", "test/**/*.test.ts", "scripts/**/*.test.ts", "rules/**/*.test.ts"],
          exclude: [...exclude, "**/*.live.test.ts"],
          testTimeout: 30_000,
          hookTimeout: 300_000,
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
