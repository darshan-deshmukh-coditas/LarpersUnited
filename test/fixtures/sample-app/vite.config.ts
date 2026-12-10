import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The factory's app runner picks a free port and passes it as PORT (M04). `API_URL` points the
// dev proxy at the API server when it is not on the default port.
export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT ?? 5173),
    strictPort: true,
    proxy: { "/api": process.env.API_URL ?? "http://localhost:3001" },
  },
  test: {
    include: ["server/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
