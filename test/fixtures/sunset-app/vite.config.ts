import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The factory's app runner picks a free port and passes it as PORT.
export default defineConfig({
  plugins: [react()],
  server: { port: Number(process.env.PORT ?? 5173), strictPort: true },
});
