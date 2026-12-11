// M10.T19: edit hygiene. Search/replace survives CRLF vs LF, tabs vs spaces and curly vs straight
// quotes; malformed tool-argument JSON becomes an error string, not a throw.
import { describe, expect, it } from "vitest";
import { applySearchReplace, normalizeForMatch, preferWholeFile, toolArgError } from "./edit-hygiene.js";

function applied(content: string, search: string, replace: string): string {
  const result = applySearchReplace(content, search, replace);
  if (!result.ok) throw new Error(`expected a match, got: ${result.error}`);
  return result.content;
}

describe("normalizeForMatch", () => {
  it("unifies line endings, tabs, trailing space, quotes and NBSP", () => {
    expect(normalizeForMatch("a\r\nb\rc\n")).toBe("a\nb\nc\n");
    expect(normalizeForMatch("\tx")).toBe("  x");
    expect(normalizeForMatch("x  \t\ny ")).toBe("x\ny");
    expect(normalizeForMatch("‘a’ “b” ′ ″")).toBe("'a' \"b\" ' \"");
    expect(normalizeForMatch("a b")).toBe("a b");
  });
});

describe("applySearchReplace", () => {
  it("replaces an exact match", () => {
    expect(applied("const a = 1;\nconst b = 2;\n", "const b = 2;", "const b = 3;")).toBe(
      "const a = 1;\nconst b = 3;\n",
    );
  });

  it("matches an LF search against a CRLF file and keeps CRLF endings", () => {
    const file = "line one\r\nconst x = 1;\r\nconst y = 2;\r\nline four\r\n";
    const out = applied(file, "const x = 1;\nconst y = 2;\n", "const x = 10;\nconst y = 20;\n");
    expect(out).toBe("line one\r\nconst x = 10;\r\nconst y = 20;\r\nline four\r\n");
    expect(out.replace(/\r\n/g, "")).not.toMatch(/\n/);
  });

  it("matches a CRLF search against an LF file and keeps LF endings", () => {
    const out = applied("a\nb\nc\n", "b\r\n", "B\r\n");
    expect(out).toBe("a\nB\nc\n");
  });

  it("matches spaces in the search against tabs in the file", () => {
    const file = "function f() {\n\tif (x) {\n\t\treturn 1;\n\t}\n}\n";
    const search = "  if (x) {\n    return 1;\n  }";
    const out = applied(file, search, "\tif (x) {\n\t\treturn 2;\n\t}");
    expect(out).toBe("function f() {\n\tif (x) {\n\t\treturn 2;\n\t}\n}\n");
  });

  it("matches curly quotes in the search against straight quotes in the file", () => {
    const file = "const s = 'hello';\nconst t = \"world\";\n";
    const search = "const s = ‘hello’;\nconst t = “world”;";
    const out = applied(file, search, "const s = 'hi';\nconst t = \"there\";");
    expect(out).toBe("const s = 'hi';\nconst t = \"there\";\n");
  });

  it("keeps the line ending of the last matched line when the replacement has none", () => {
    const out = applied("a\r\nb\r\nc", "b\n", "B");
    expect(out).toBe("a\r\nB\r\nc");
  });

  it("returns an error string when the search block is missing", () => {
    const result = applySearchReplace("a\nb\n", "zzz", "y");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not found/);
  });

  it("returns an error string when the exact search is ambiguous", () => {
    const result = applySearchReplace("x = 1;\nx = 1;\n", "x = 1;", "x = 2;");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/more than one/);
  });

  it("returns an error string when the normalized search is ambiguous", () => {
    const result = applySearchReplace("\tx = 'a';\r\n\tx = 'a';\r\n", "  x = ‘a’;", "y");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/more than one/);
  });

  it("returns an error string for an empty search block", () => {
    const result = applySearchReplace("a\n", "  \n", "b");
    expect(result.ok).toBe(false);
  });
});

describe("preferWholeFile", () => {
  it("prefers a whole-file rewrite only for small files on tier S", () => {
    expect(preferWholeFile(50, "S")).toBe(true);
    expect(preferWholeFile(199, "S")).toBe(true);
    expect(preferWholeFile(200, "S")).toBe(false);
    expect(preferWholeFile(50, "M")).toBe(false);
    expect(preferWholeFile(50, "L")).toBe(false);
  });
});

describe("toolArgError", () => {
  it("parses valid JSON", () => {
    expect(toolArgError('{"path":"a.ts"}')).toEqual({ ok: true, value: { path: "a.ts" } });
  });

  it("turns malformed JSON into an error string instead of throwing", () => {
    const raw = '{"path": "a.ts", "content": "x' + "y".repeat(500);
    let result: ReturnType<typeof toolArgError> | undefined;
    expect(() => {
      result = toolArgError(raw);
    }).not.toThrow();
    expect(result?.ok).toBe(false);
    if (result && !result.ok) {
      expect(typeof result.error).toBe("string");
      expect(result.error).toMatch(/not valid JSON/);
      expect(result.error).toMatch(/Send valid JSON/);
      expect(result.error).toContain('{"path": "a.ts"');
      expect(result.error.length).toBeLessThan(400);
    }
  });

  it("handles empty and non-string input", () => {
    for (const raw of ["", "   ", undefined, null, 42, { a: 1 }]) {
      const result = toolArgError(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/Send valid JSON/);
    }
  });
});
