import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3001);
const staticDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");

createApp(staticDir).listen(port, () => {
  console.log(`sample-app listening on http://localhost:${String(port)}`);
});
