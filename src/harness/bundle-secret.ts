/**
 * AUTH-03 static check (M05.07): the frontend production bundle must hold neither the
 * `POTATO_CLIENT_SECRET` value nor the literal `client_secret`. Run it after the build.
 * Findings name the file and what was found, never the secret itself.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { PotatoMode } from "../core/services.js";
import { harness, type Check, type CheckFinding } from "./registry.js";

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|mp[34]|webm|pdf|zip|gz|br)$/i;

export interface BundleSecretOptions {
  /** The build output folder (`dist/`, `build/`). */
  dir: string;
  /** The value of `POTATO_CLIENT_SECRET`. When unset or empty only the literal is looked for. */
  secret?: string | undefined;
}

export interface BundleSecretResult {
  ok: boolean;
  scanned: number;
  findings: CheckFinding[];
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

export function checkBundleSecret(options: BundleSecretOptions): BundleSecretResult {
  const findings: CheckFinding[] = [];
  let scanned = 0;
  try {
    statSync(options.dir);
  } catch {
    return {
      ok: false,
      scanned,
      findings: [
        { rule: "AUTH-03", message: `AUTH-03 check could not find the build folder ${options.dir}.` },
      ],
    };
  }
  const secret = options.secret !== undefined && options.secret.length >= 4 ? options.secret : undefined;
  for (const file of walk(options.dir)) {
    if (BINARY.test(file) || statSync(file).size > MAX_FILE_BYTES) continue;
    scanned++;
    const text = readFileSync(file, "utf8");
    const rel = path.relative(options.dir, file).split(path.sep).join("/");
    if (secret !== undefined && text.includes(secret)) {
      findings.push({
        rule: "AUTH-03",
        message: `The frontend bundle file ${rel} contains the client secret value.`,
      });
    }
    if (/client_secret/i.test(text)) {
      findings.push({
        rule: "AUTH-03",
        message: `The frontend bundle file ${rel} contains the text "client_secret".`,
      });
    }
  }
  return { ok: findings.length === 0, scanned, findings };
}

/** A harness check named `auth-bundle`. It looks at the build folder, not the page, so it runs once. */
export function bundleSecretCheck(options: BundleSecretOptions): Check {
  let done = false;
  return {
    name: "auth-bundle",
    run() {
      if (done) return Promise.resolve({ ok: true, findings: [] });
      done = true;
      const result = checkBundleSecret(options);
      return Promise.resolve({ ok: result.ok, findings: result.findings, data: { scanned: result.scanned } });
    },
  };
}

/** Register it, unless Potato is `off`. Returns a function that removes it again. */
export function registerBundleSecretCheck(potato: PotatoMode, options: BundleSecretOptions): () => void {
  if (potato === "off") return () => undefined;
  return harness.register(bundleSecretCheck(options));
}
