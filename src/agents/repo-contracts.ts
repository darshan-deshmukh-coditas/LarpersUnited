/**
 * The existing API contracts of the target, for the spec writers, the spec judge and (later) the test author.
 *
 * Free models invent response shapes (a bare array where the route returns `{ items: [...] }`), so the sealed
 * tests and the coder can never agree. This scans the target's Express route registrations
 * (`app.get(...)`, `router.post(...)` ...) in `server/`, `src/` and `api/` and writes, per route, its method,
 * path, file:line, the `res.json(...)` / `res.send(...)` excerpt from the handler, and the shape an existing
 * test asserts for that path. Text only, capped at about 4k characters. Deterministic, no model.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { repoView } from "./repo-view.js";

export const CONTRACTS_CAP = 4000;
const ROUTE_DIRS = /^(?:server|src|api)\//;
const SOURCE = /\.(?:ts|js|mts|mjs|cts|cjs)$/;
const TEST_FILE = /(?:\.test\.|\.spec\.|(?:^|\/)__tests__\/|(?:^|\/)tests?\/)/;
const SKIP = /(?:^|\/)(?:node_modules|dist|dist-server|coverage|\.factory|\.sealed|var)\//;
const ROUTE =
  /\b(?:app|router|api|server|[a-zA-Z_$]*[Rr]outer)\s*\.\s*(get|post|put|patch|delete)\s*\(\s*(['"`])([^'"`]+)\2/g;
const ROUTE_START =
  /\b(?:app|router|api|server|[a-zA-Z_$]*[Rr]outer)\s*\.\s*(?:get|post|put|patch|delete)\s*\(/;
const HANDLER_LINES = 15;
const EXCERPT_LINES = 5;

export interface RouteContract {
  method: string;
  path: string;
  file: string;
  line: number;
  /** The `res.json(...)` excerpt(s) as written, or "" when none was found. */
  response: string;
  /** The assertion from an existing test on this path, or "". */
  tested: string;
}

function read(target: string, file: string): string | undefined {
  try {
    return readFileSync(path.join(target, file), "utf8");
  } catch {
    return undefined;
  }
}

/** Lines from `start` (0-based) through the close of the first `res.json(`/`res.send(` call, at most 5. */
function excerptFrom(lines: string[], start: number): string {
  const out: string[] = [];
  let depth = 0;
  for (let i = start; i < lines.length && out.length < EXCERPT_LINES; i++) {
    const line = lines[i] ?? "";
    const text =
      i === start
        ? line.slice(line.search(/\bres\s*\.\s*(?:status\([^)]*\)\s*\.\s*)?(?:json|send)\s*\(/))
        : line;
    out.push(i === start ? text.trim() : line.trimEnd());
    for (const ch of text) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
    }
    if (depth <= 0) break;
  }
  return out.join("\n");
}

function responseOf(lines: string[], routeLine: number): string {
  const found: string[] = [];
  const end = Math.min(lines.length, routeLine + HANDLER_LINES);
  for (let i = routeLine; i < end; i++) {
    if (i > routeLine && ROUTE_START.test(lines[i] ?? "")) break; // the next route
    if (/\bres\s*\.\s*(?:status\([^)]*\)\s*\.\s*)?(?:json|send)\s*\(/.test(lines[i] ?? "")) {
      found.push(excerptFrom(lines, i));
      if (found.length >= 2) break;
    }
  }
  return found.join("\n");
}

/** The first assertion on the response body in a test that requests this path. */
function testedShape(tests: { file: string; lines: string[] }[], method: string, routePath: string): string {
  const literal = routePath.replace(/:[A-Za-z_]\w*/g, "");
  const base = literal.split("/").filter(Boolean).join("/");
  for (const t of tests) {
    for (let i = 0; i < t.lines.length; i++) {
      const line = t.lines[i] ?? "";
      const call = new RegExp(
        `\\.${method.toLowerCase()}\\s*\\(\\s*['"\`]/?${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
      );
      if (!call.test(line)) continue;
      for (let j = i; j < Math.min(t.lines.length, i + 12); j++) {
        const a = t.lines[j] ?? "";
        if (/expect\s*\([^)]*\.body/.test(a)) return `${t.file}:${String(j + 1)}: ${a.trim()}`;
      }
    }
  }
  return "";
}

/** Every Express route in the target with its response excerpt and tested shape. */
export function findRouteContracts(target: string): RouteContract[] {
  let files: string[];
  try {
    files = repoView(target).files.filter((f) => ROUTE_DIRS.test(f) && SOURCE.test(f) && !SKIP.test(f));
  } catch {
    return [];
  }
  const tests: { file: string; lines: string[] }[] = [];
  const sources: { file: string; lines: string[] }[] = [];
  for (const file of files) {
    const text = read(target, file);
    if (text === undefined) continue;
    (TEST_FILE.test(file) ? tests : sources).push({ file, lines: text.split(/\r?\n/) });
  }
  const routes: RouteContract[] = [];
  for (const { file, lines } of sources) {
    lines.forEach((line, i) => {
      for (const m of line.matchAll(ROUTE)) {
        const method = (m[1] ?? "get").toUpperCase();
        const routePath = m[3] ?? "";
        routes.push({
          method,
          path: routePath,
          file,
          line: i + 1,
          response: responseOf(lines, i),
          tested: testedShape(tests, method, routePath),
        });
      }
    });
  }
  return routes;
}

/** The contracts as one text block for a prompt, at most about 4k characters. "" when the target has no routes. */
export function renderContracts(routes: readonly RouteContract[], cap = CONTRACTS_CAP): string {
  let out = "";
  let shown = 0;
  for (const r of routes) {
    const block = [
      `${r.method} ${r.path}  (${r.file}:${String(r.line)})`,
      r.response === ""
        ? "  response: (not found in the handler)"
        : `  response as written:\n${indent(r.response)}`,
      ...(r.tested === "" ? [] : [`  existing test asserts: ${r.tested}`]),
    ].join("\n");
    if (out.length + block.length + 2 > cap) break;
    out += (out === "" ? "" : "\n\n") + block;
    shown++;
  }
  if (shown < routes.length) out += `\n\n... and ${String(routes.length - shown)} more route(s)`;
  return out;
}

const indent = (text: string): string =>
  text
    .split("\n")
    .map((l) => `    ${l.trim()}`)
    .join("\n");

/** The target's existing API responses as fixed contracts, as prompt text. */
export async function extractContracts(target: string): Promise<string> {
  return Promise.resolve(renderContracts(findRouteContracts(target)));
}
