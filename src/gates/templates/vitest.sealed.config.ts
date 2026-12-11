// Dropped into a throwaway copy by the sealed-test runner (M08.03). The target's own config is not used.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [".sealed/api/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    passWithNoTests: true,
  },
});
