/**
 * Security headers probe (M09.08, spec §7e): `helmet()` is on, there is no `x-powered-by`, and an
 * error answer carries no stack trace.
 */
import type { ProbeResult } from "./bola.js";

export interface HeadersTarget {
  baseUrl: string;
  /** A route that answers: `/api/health`. */
  path: string;
  /** A route that fails: default `/__no_such_route__`, which should 404 cleanly. */
  errorPath?: string;
}

const STACK = /\bat\s+[\w$.<>]+\s*\(.*:\d+:\d+\)|node_modules|"stack"\s*:/;

export async function probeHeaders(target: HeadersTarget): Promise<ProbeResult> {
  const problems: string[] = [];
  const ok = await fetch(new URL(target.path, target.baseUrl));
  await ok.arrayBuffer();
  if (ok.headers.get("x-powered-by") !== null)
    problems.push("`x-powered-by` is set: use helmet() or app.disable('x-powered-by')");
  if (ok.headers.get("x-content-type-options") !== "nosniff") {
    problems.push("`x-content-type-options: nosniff` is missing: add helmet()");
  }

  const failed = await fetch(new URL(target.errorPath ?? "/__no_such_route__", target.baseUrl));
  const body = await failed.text();
  if (STACK.test(body)) problems.push(`the ${String(failed.status)} answer holds a stack trace`);
  if (failed.headers.get("x-powered-by") !== null) problems.push("`x-powered-by` is set on error answers");

  return problems.length === 0
    ? { ok: true, message: "helmet headers are on, no x-powered-by, no stack traces." }
    : { ok: false, message: `Headers: ${problems.join("; ")}.` };
}
