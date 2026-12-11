/**
 * Limits probe (M09.08, spec §7e): a body over the size limit gets 413, `limit=10000` on a list
 * endpoint gets 400, and the auth route answers 429 after too many tries.
 */
import type { ProbeResult } from "./bola.js";

export interface LimitsTarget {
  baseUrl: string;
  /** A list endpoint that takes `limit`: `/api/risks`. Skipped when unset. */
  listPath?: string;
  /** Bearer token for the list endpoint, if it needs one. */
  token?: string;
  /** A POST route that takes a JSON body. Skipped when unset. */
  bodyPath?: string;
  /** The login or token route. Skipped when unset. */
  authPath?: string;
  /** How many auth tries before a 429 is required. Default 30. */
  authTries?: number;
  /** Size of the oversized body, in bytes. Default 2 MiB. */
  bodyBytes?: number;
}

export async function probeLimits(target: LimitsTarget): Promise<ProbeResult> {
  const problems: string[] = [];
  const checked: string[] = [];
  const headers = target.token === undefined ? {} : { authorization: `Bearer ${target.token}` };

  if (target.listPath !== undefined) {
    const url = new URL(target.listPath, target.baseUrl);
    url.searchParams.set("limit", "10000");
    const response = await fetch(url, { headers });
    await response.arrayBuffer();
    checked.push("limit");
    if (response.status !== 400) {
      problems.push(
        `limit=10000 on ${target.listPath} got ${String(response.status)}, expected 400 (a maximum page size)`,
      );
    }
  }

  if (target.bodyPath !== undefined) {
    const response = await fetch(new URL(target.bodyPath, target.baseUrl), {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ filler: "x".repeat(target.bodyBytes ?? 2 * 1024 * 1024) }),
    });
    await response.arrayBuffer();
    checked.push("body size");
    if (response.status !== 413) {
      problems.push(
        `a ${String(target.bodyBytes ?? 2 * 1024 * 1024)}-byte body on ${target.bodyPath} got ${String(response.status)}, expected 413`,
      );
    }
  }

  if (target.authPath !== undefined) {
    const tries = target.authTries ?? 30;
    let limited = false;
    for (let i = 0; i < tries && !limited; i += 1) {
      const response = await fetch(new URL(target.authPath, target.baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "probe@example.invalid", password: "wrong" }),
      });
      await response.arrayBuffer();
      limited = response.status === 429;
    }
    checked.push("auth rate limit");
    if (!limited) problems.push(`${target.authPath} never answered 429 in ${String(tries)} tries`);
  }

  if (checked.length === 0) return { ok: true, message: "Limits: nothing to probe." };
  return problems.length === 0
    ? { ok: true, message: `Limits hold (${checked.join(", ")}).` }
    : { ok: false, message: `Limits: ${problems.join("; ")}.` };
}
