/**
 * Preflight check of the real Potato credentials (M05.08). One `client_credentials` call with the
 * non-production credentials proves they work, with no person and no user data. The preflight
 * station (M14) calls it. It never throws: a failure comes back as `ok: false` with a message
 * that M14 shows as a §5 case (c) "missing secret or service".
 */
import type { PotatoMode } from "../core/services.js";

export type PotatoEnvironment = "non-production" | "production" | "unknown";

export interface PotatoCheckResult {
  ok: boolean;
  /** False when no call was made (Potato `stub` or `off`). That is not a failure. */
  checked: boolean;
  /** Which credential set is loaded (AUTH-09), from the global `ENV` variable: `dev` or `prod`. */
  environment: PotatoEnvironment;
  error?: string;
  note?: string;
}

export interface PotatoCheckOptions {
  /** The run's Potato mode. Default `full`. */
  mode?: PotatoMode;
  timeoutMs?: number;
}

type EnvLike = Readonly<Record<string, string | undefined>>;

export function potatoEnvironment(env: EnvLike): PotatoEnvironment {
  const value = env["ENV"]?.trim().toLowerCase();
  if (value === "dev") return "non-production";
  if (value === "prod") return "production";
  return "unknown";
}

const REQUIRED = ["POTATO_CLIENT_ID", "POTATO_CLIENT_SECRET", "POTATO_BASE_URL"] as const;

export async function checkPotatoCredentials(
  env: EnvLike,
  options: PotatoCheckOptions = {},
): Promise<PotatoCheckResult> {
  const environment = potatoEnvironment(env);
  const mode = options.mode ?? "full";
  if (mode === "off") {
    return { ok: true, checked: false, environment, note: "not checked: Potato is off" };
  }
  const missing = REQUIRED.filter((name) => !env[name]);
  if (mode === "stub") {
    return { ok: true, checked: false, environment, note: "not checked: no credentials" };
  }
  if (missing.length > 0) {
    return { ok: false, checked: false, environment, error: `Missing ${missing.join(", ")} in .env.` };
  }
  if (environment === "production") {
    return {
      ok: false,
      checked: false,
      environment,
      error:
        "ENV is prod: the factory must use the non-production Potato app (AUTH-09). Set ENV=dev with dev credentials.",
    };
  }

  const base = (env["POTATO_BASE_URL"] ?? "").replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: env["POTATO_CLIENT_ID"] ?? "",
        client_secret: env["POTATO_CLIENT_SECRET"] ?? "",
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    if (!res.ok) {
      return {
        ok: false,
        checked: true,
        environment,
        error: `Potato rejected the client_credentials call with status ${String(res.status)}. Check POTATO_CLIENT_ID and POTATO_CLIENT_SECRET.`,
      };
    }
    const body = (await res.json().catch(() => undefined)) as { access_token?: unknown } | undefined;
    if (typeof body?.access_token !== "string" || body.access_token === "") {
      return {
        ok: false,
        checked: true,
        environment,
        error: "Potato answered 200 but sent no access_token.",
      };
    }
    return { ok: true, checked: true, environment };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    return { ok: false, checked: true, environment, error: `Could not reach Potato at ${base}: ${reason}.` };
  }
}
