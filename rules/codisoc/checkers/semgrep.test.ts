// M09.T14: the Codisoc Semgrep rules, through the built-in scanner (always) and through semgrep (when installed).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { hasSemgrep, runSemgrep, scanSource, SEMGREP_DIR } from "./scan.js";

const checkers = (file: string, text: string): string[] => scanSource(file, text).map((f) => f.checker);

describe("M09.T14 raw SQL (codisoc/raw-sql)", () => {
  it("flags a raw sequelize.query built with string concatenation or a template", () => {
    expect(
      checkers("a.repo.ts", "const r = await sequelize.query('SELECT * FROM t WHERE id = ' + id);"),
    ).toEqual(["codisoc/raw-sql"]);
    expect(checkers("a.repo.ts", "await sequelize.query(`SELECT * FROM t WHERE id = ${id}`);")).toEqual([
      "codisoc/raw-sql",
    ]);
    expect(
      checkers(
        "a.repo.ts",
        "await sequelize.query(\n  'SELECT ' + cols + ' FROM t',\n  { type: QueryTypes.SELECT },\n);",
      ),
    ).toEqual(["codisoc/raw-sql"]);
  });

  it("does not flag the same query with replacements or bind", () => {
    expect(
      checkers(
        "a.repo.ts",
        "await sequelize.query('SELECT * FROM t WHERE id = :id', { replacements: { id } });",
      ),
    ).toEqual([]);
    expect(
      checkers("a.repo.ts", "await sequelize.query(`SELECT * FROM t WHERE id = $1`, { bind: [id] });"),
    ).toEqual([]);
    expect(
      checkers(
        "a.repo.ts",
        "await sequelize.query('SELECT ' + 'a, b' + ' FROM t', { type: QueryTypes.SELECT });",
      ),
    ).toEqual([]);
  });

  it("ignores comments, tests and queries that are not strings", () => {
    expect(checkers("a.repo.ts", "// sequelize.query('x' + y)\n")).toEqual([]);
    expect(checkers("a.repo.test.ts", "sequelize.query('x' + y);")).toEqual([]);
    expect(
      checkers("api.ts", "builder.query<Item[], void>({ query: () => '/items', providesTags: ['Item'] });"),
    ).toEqual([]);
  });

  it("reports the line of the call", () => {
    const [finding] = scanSource("a.repo.ts", "const a = 1;\n\nawait sequelize.query('x' + y);\n");
    expect(finding).toMatchObject({ line: 3, checker: "codisoc/raw-sql" });
  });
});

describe("M09.T14 Zod .strict() (codisoc/zod-strict)", () => {
  it("flags a request schema without .strict() in a .type.ts file", () => {
    const text = "export const Z = z.object({ body: z.object({ name: z.string() }).strict() });\n";
    expect(checkers("risk.type.ts", text)).toEqual(["codisoc/zod-strict"]); // the outer object
    expect(checkers("risk.type.ts", "export const Z = z.object({ name: z.string() });")).toEqual([
      "codisoc/zod-strict",
    ]);
  });

  it("accepts a strict schema, and ignores other files", () => {
    expect(
      checkers(
        "risk.type.ts",
        "export const Z = z.object({ body: z.object({ a: z.string() }).strict() }).strict();",
      ),
    ).toEqual([]);
    expect(checkers("risk.service.ts", "const Z = z.object({ a: z.string() });")).toEqual([]);
  });
});

describe("M09.T14 RTK tags (codisoc/rtk-tags)", () => {
  const api = (body: string): string =>
    `export const api = baseApi.injectEndpoints({ endpoints: (builder) => ({ ${body} }) });`;

  it("flags a query without providesTags and a mutation without invalidatesTags", () => {
    expect(
      checkers("risk.api.ts", api("list: builder.query<Item[], void>({ query: () => '/items' }),")),
    ).toEqual(["codisoc/rtk-tags"]);
    expect(
      checkers(
        "risk.api.ts",
        api("add: builder.mutation<Item, Add>({ query: (b) => ({ url: '/items', body: b }) }),"),
      ),
    ).toEqual(["codisoc/rtk-tags"]);
  });

  it("accepts endpoints that provide and invalidate tags", () => {
    const text = api(
      "list: builder.query<Item[], void>({ query: () => '/items', providesTags: ['Item'] }), add: builder.mutation<Item, Add>({ query: (b) => ({ url: '/items', body: b }), invalidatesTags: ['Item'] }),",
    );
    expect(checkers("risk.api.ts", text)).toEqual([]);
  });

  it("only looks at files that define endpoints", () => {
    expect(checkers("other.ts", "const q = thing.query({ a: 1 });")).toEqual([]);
  });
});

describe("M09.T14 data-slot in CSS (codisoc/no-data-slot)", () => {
  it("flags a data-slot selector in app CSS", () => {
    expect(checkers("app.css", ".x [data-slot='button'] { color: red; }")).toEqual(["codisoc/no-data-slot"]);
    expect(checkers("app.css", ".x { color: red; }")).toEqual([]);
  });
});

describe("the semgrep rule files", () => {
  const files = readdirSync(SEMGREP_DIR).filter((name) => name.endsWith(".yml"));

  it("hold the four checkers, each rule with id, message, severity and a pattern", () => {
    const names = new Set<string>();
    for (const file of files) {
      const parsed = parse(readFileSync(path.join(SEMGREP_DIR, file), "utf8")) as {
        rules: {
          id: string;
          message: string;
          severity: string;
          languages: string[];
          metadata: { checker: string };
        }[];
      };
      expect(parsed.rules.length).toBeGreaterThan(0);
      for (const rule of parsed.rules) {
        expect(rule.id).toMatch(/^codisoc-/);
        expect(rule.message.length).toBeGreaterThan(10);
        expect(rule.severity).toBe("ERROR");
        expect(rule.languages.length).toBeGreaterThan(0);
        names.add(rule.metadata.checker);
      }
    }
    expect([...names].sort()).toEqual([
      "codisoc/no-data-slot",
      "codisoc/raw-sql",
      "codisoc/rtk-tags",
      "codisoc/zod-strict",
    ]);
  });

  it.skipIf(!hasSemgrep())("find the same problems when run through semgrep", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "semgrep-"));
    try {
      mkdirSync(path.join(dir, "src"));
      writeFileSync(
        path.join(dir, "src", "a.repo.ts"),
        "await sequelize.query('SELECT ' + x);\nawait sequelize.query('SELECT :x', { replacements: { x } });\n",
      );
      const found = runSemgrep(dir);
      expect(found.map((f) => [f.checker, f.line])).toEqual([["codisoc/raw-sql", 1]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
