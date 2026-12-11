/**
 * Object-level authorization probe (M09.08, spec §7e, OWASP API #1): user B must not read user A's
 * object. The integration station (M08) fills this template in for every new `:id` route it finds in
 * the repo map, with two tokens from the Potato stub (or the codebase's own test login).
 */
export interface BolaTarget {
  baseUrl: string;
  /** The route with the id filled in: `/api/risks/42`. */
  path: string;
  method?: string;
  /** The token of the user who owns the object. */
  ownerToken: string;
  /** The token of another user, with the same permissions. */
  otherToken: string;
}

export interface ProbeResult {
  ok: boolean;
  /** What was seen, in a line a coder can act on. */
  message: string;
}

async function call(target: BolaTarget, token: string): Promise<number> {
  const response = await fetch(new URL(target.path, target.baseUrl), {
    method: target.method ?? "GET",
    headers: { authorization: `Bearer ${token}` },
  });
  await response.arrayBuffer();
  return response.status;
}

export async function probeBola(target: BolaTarget): Promise<ProbeResult> {
  const own = await call(target, target.ownerToken);
  if (own < 200 || own >= 300) {
    return {
      ok: false,
      message: `Probe not valid: the owner got ${String(own)} on ${target.path}; expected 2xx, so the other user's answer means nothing.`,
    };
  }
  const other = await call(target, target.otherToken);
  if (other === 403 || other === 404) {
    return { ok: true, message: `${target.path}: another user gets ${String(other)}.` };
  }
  return {
    ok: false,
    message: `BOLA: another user got ${String(other)} on ${target.path}; expected 403 or 404. Check that the object belongs to the caller (spec §7e).`,
  };
}
