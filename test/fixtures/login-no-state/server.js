// The same app as ../login-good, with the state check switched off. Login test 2 must fail on it.
import { createLoginApp } from "../login-good/app.js";

const port = Number(process.env.PORT ?? 3003);
createLoginApp({ checkState: false }).listen(port, () => {
  console.log(`login-no-state listening on http://localhost:${String(port)}`);
});
