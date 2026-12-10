import { createLoginApp } from "./app.js";

const port = Number(process.env.PORT ?? 3002);
createLoginApp().listen(port, () => {
  console.log(`login-good listening on http://localhost:${String(port)}`);
});
