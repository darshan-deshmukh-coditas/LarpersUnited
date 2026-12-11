import { createLoginApp, hashPassword } from "./app.js";

// Optional email and password sign-in next to Potato SSO, for running without Potato credentials:
//   EMAIL_LOGIN_USER=dev@coditas.com EMAIL_LOGIN_PASSWORD=<a password> node server.js
const user = process.env.EMAIL_LOGIN_USER;
const password = process.env.EMAIL_LOGIN_PASSWORD;
const emailLogin =
  user && password ? { accounts: [{ email: user, passwordHash: hashPassword(password) }] } : undefined;

const port = Number(process.env.PORT ?? 3002);
createLoginApp(emailLogin ? { emailLogin } : {}).listen(port, () => {
  console.log(
    `login-good listening on http://localhost:${String(port)}${emailLogin ? " (email sign-in on)" : ""}`,
  );
});
