// Dropped into `.sealed/` of a throwaway copy by the sealed-test runner (M08.03).
import { defineConfig } from "playwright/test";

export default defineConfig({
  testDir: "./ui",
  timeout: 30_000,
  retries: 0,
  workers: 1,
  use: { baseURL: process.env.SEALED_BASE_URL },
});
