/**
 * The SPEC.md format (M07.01, spec §2 station 1, §7b): the `SpecDoc` shape, `renderSpecMd`,
 * `parseSpecMd` and the code checks that keep the criteria honest (verbatim + sentence coverage).
 *
 * M08 and M11 read `SPEC.md` through `parseSpecMd`, so the layout here is a contract.
 */
import { z } from "zod";

const nonEmpty = z.string().min(1);

export const CHANGE_TYPES = ["feature", "enhancement", "bugfix"] as const;
export const DEFAULT_LOGIN_ROUTES = ["/auth/login", "/auth/callback"] as const;

export const CriterionSchema = z.object({ id: z.string().regex(/^AC-\d+$/), text: nonEmpty });
export type Criterion = z.infer<typeof CriterionSchema>;

export const RouteSchema = z.object({
  method: nonEmpty,
  path: nonEmpty,
  request: z.string().default(""),
  response: z.string().default(""),
  status: z.string().default("200"),
});
export type Route = z.infer<typeof RouteSchema>;

export const UiStateSchema = z.object({
  view: nonEmpty,
  loading: z.string().default(""),
  empty: z.string().default(""),
  error: z.string().default(""),
  success: z.string().default(""),
});
export type UiState = z.infer<typeof UiStateSchema>;

export const SpecDocSchema = z.object({
  changeType: z.enum(CHANGE_TYPES),
  module: nonEmpty,
  part: nonEmpty,
  userStories: z.array(nonEmpty).default([]),
  criteria: z.array(CriterionSchema).min(1),
  api: z
    .object({
      needsLogin: z.boolean().default(false),
      loginRoutes: z.array(nonEmpty).default([]),
      routes: z.array(RouteSchema).default([]),
    })
    .default({ needsLogin: false, loginRoutes: [], routes: [] }),
  uiStates: z.array(UiStateSchema).default([]),
  assumptions: z.array(nonEmpty).default([]),
  openQuestions: z.array(nonEmpty).default([]),
});
export type SpecDoc = z.infer<typeof SpecDocSchema>;

const NONE = "_none_";

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const cell = (text: string): string => oneLine(text).replace(/\|/g, "\\|");

function bullets(items: readonly string[]): string[] {
  return items.length === 0 ? [NONE] : items.map((item) => `- ${oneLine(item)}`);
}

function table(header: string[], rows: string[][]): string[] {
  return [
    `| ${header.join(" | ")} |`,
    `|${header.map(() => "---").join("|")}|`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ];
}

/** Render a `SpecDoc` as the `SPEC.md` text. */
export function renderSpecMd(spec: SpecDoc): string {
  const loginRoutes = spec.api.needsLogin
    ? spec.api.loginRoutes.length > 0
      ? spec.api.loginRoutes
      : [...DEFAULT_LOGIN_ROUTES]
    : [];
  const lines = [
    `# SPEC: ${oneLine(spec.part)}`,
    "",
    "## Change type, module and part",
    `- Change type: ${spec.changeType}`,
    `- Module: ${oneLine(spec.module)}`,
    `- Part: ${oneLine(spec.part)}`,
    "",
    "## User stories",
    ...bullets(spec.userStories),
    "",
    "## Acceptance criteria",
    ...spec.criteria.map((c) => `- ${c.id}: ${oneLine(c.text)}`),
    "",
    "## API contract",
    `needsLogin: ${String(spec.api.needsLogin)}`,
    `loginRoutes: ${loginRoutes.length > 0 ? loginRoutes.join(", ") : "none"}`,
    "",
    ...table(
      ["Method", "Path", "Request", "Response", "Status"],
      spec.api.routes.map((r) => [r.method, r.path, r.request, r.response, r.status]),
    ),
    "",
    "## UI states",
    ...table(
      ["View", "Loading", "Empty", "Error", "Success"],
      spec.uiStates.map((s) => [s.view, s.loading, s.empty, s.error, s.success]),
    ),
    "",
    "## Assumptions",
    ...bullets(spec.assumptions),
    "",
    "## Open questions",
    ...bullets(spec.openQuestions),
    "",
  ];
  return lines.join("\n");
}

function sections(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading?.[1]) {
      current = [];
      out.set(heading[1].toLowerCase(), current);
    } else current?.push(line);
  }
  return out;
}

function parseBullets(lines: readonly string[] | undefined): string[] {
  return (lines ?? [])
    .map((line) => /^-\s+(.*)$/.exec(line)?.[1]?.trim())
    .filter((item): item is string => item !== undefined && item !== "");
}

function parseTable(lines: readonly string[] | undefined): string[][] {
  const rows = (lines ?? []).filter((line) => line.trim().startsWith("|"));
  return rows.slice(2).map((line) =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split(/(?<!\\)\|/)
      .map((c) => c.replace(/\\\|/g, "|").trim()),
  );
}

function field(lines: readonly string[] | undefined, name: string): string | undefined {
  for (const line of lines ?? []) {
    const m = new RegExp(`^-?\\s*${name}:\\s*(.*)$`, "i").exec(line.trim());
    if (m) return m[1]?.trim();
  }
  return undefined;
}

/** Read a `SPEC.md` written by `renderSpecMd` back into a `SpecDoc`. Throws on a missing section. */
export function parseSpecMd(text: string): SpecDoc {
  const parts = sections(text);
  const need = (name: string): string[] => {
    const found = parts.get(name);
    if (!found) throw new Error(`SPEC.md has no "${name}" section`);
    return found;
  };
  const head = need("change type, module and part");
  const api = need("api contract");
  const loginText = field(api, "loginRoutes") ?? "none";
  const criteria = parseBullets(need("acceptance criteria")).flatMap((item) => {
    const m = /^(AC-\d+):\s*(.*)$/.exec(item);
    return m?.[1] && m[2] ? [{ id: m[1], text: m[2] }] : [];
  });

  return SpecDocSchema.parse({
    changeType: field(head, "Change type"),
    module: field(head, "Module"),
    part: field(head, "Part"),
    userStories: parseBullets(need("user stories")),
    criteria,
    api: {
      needsLogin: field(api, "needsLogin") === "true",
      loginRoutes:
        loginText === "none"
          ? []
          : loginText
              .split(",")
              .map((p) => p.trim())
              .filter(Boolean),
      routes: parseTable(api).map(([method, path, request, response, status]) => ({
        method,
        path,
        request,
        response,
        status,
      })),
    },
    uiStates: parseTable(need("ui states")).map(([view, loading, empty, error, success]) => ({
      view,
      loading,
      empty,
      error,
      success,
    })),
    assumptions: parseBullets(need("assumptions")),
    openQuestions: parseBullets(need("open questions")),
  });
}

/** Collapse whitespace, the only difference the verbatim check forgives. */
export function normaliseText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Criterion ids whose text is not a substring of the problem (after whitespace normalisation). */
export function checkVerbatim(problem: string, criteria: readonly Criterion[]): string[] {
  const haystack = normaliseText(problem);
  return criteria.filter((c) => !haystack.includes(normaliseText(c.text))).map((c) => c.id);
}

export interface ProblemSentence {
  text: string;
  start: number;
  end: number;
}

/** The problem's sentences with their spans in the whitespace-normalised problem. */
export function problemSentences(problem: string): ProblemSentence[] {
  const text = normaliseText(problem);
  const out: ProblemSentence[] = [];
  let start = 0;
  const boundary = /(?<=[.!?])\s+(?=["'“(]?[A-Z0-9])/g;
  for (const m of text.matchAll(boundary)) {
    out.push({ text: text.slice(start, m.index), start, end: m.index });
    start = m.index + m[0].length;
  }
  if (start < text.length) out.push({ text: text.slice(start), start, end: text.length });
  return out;
}

/** Which criteria touch each problem sentence. Criteria that are not verbatim map to nothing. */
export function sentenceMap(
  problem: string,
  criteria: readonly Criterion[],
): { sentence: string; criteria: string[] }[] {
  const haystack = normaliseText(problem);
  const spans = criteria.flatMap((c) => {
    const needle = normaliseText(c.text);
    const at = haystack.indexOf(needle);
    return at < 0 ? [] : [{ id: c.id, start: at, end: at + needle.length }];
  });
  return problemSentences(problem).map((s) => ({
    sentence: s.text,
    criteria: spans.filter((c) => c.start < s.end && c.end > s.start).map((c) => c.id),
  }));
}

/** Problem sentences that no criterion maps to. */
export function uncoveredSentences(problem: string, criteria: readonly Criterion[]): string[] {
  return sentenceMap(problem, criteria)
    .filter((entry) => entry.criteria.length === 0)
    .map((entry) => entry.sentence);
}

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/**
 * Plain-code repair, used when a model still paraphrases after its re-ask: a criterion that is not a
 * verbatim copy becomes the exact problem text it most overlaps with (case-insensitive substring first,
 * else the problem sentence sharing the most words), and every problem sentence left uncovered gets a
 * new criterion with its exact words. Ids are kept, so other parts of the spec still point at them.
 */
export function repairCriteria(problem: string, criteria: readonly Criterion[]): Criterion[] {
  const haystack = normaliseText(problem);
  const lower = haystack.toLowerCase();
  const sentences = problemSentences(problem);
  const bad = new Set(checkVerbatim(problem, criteria));
  const fixed = criteria.map((c) => {
    if (!bad.has(c.id)) return c;
    const needle = normaliseText(c.text).replace(/^["'“]+|["'”.]+$/g, "");
    const at = needle.length > 0 ? lower.indexOf(needle.toLowerCase()) : -1;
    if (at >= 0) return { ...c, text: haystack.slice(at, at + needle.length) };
    const mine = new Set(words(c.text));
    let best = sentences[0];
    let bestScore = -1;
    for (const s of sentences) {
      const score = words(s.text).filter((w) => mine.has(w)).length;
      if (score > bestScore) {
        best = s;
        bestScore = score;
      }
    }
    return best ? { ...c, text: best.text } : c;
  });
  let next = fixed.reduce((max, c) => Math.max(max, Number(c.id.slice(3)) || 0), 0);
  for (const sentence of uncoveredSentences(problem, fixed)) {
    next += 1;
    fixed.push({ id: `AC-${String(next)}`, text: sentence });
  }
  return fixed;
}
