import { describe, expect, it } from "vitest";
import { isPlaceholderCommand, isPlaceholderPath } from "./placeholder";

describe("isPlaceholderPath", () => {
  it("flags descriptions", () => {
    expect(isPlaceholderPath("items page source file")).toBe(true);
    expect(isPlaceholderPath("itemspage")).toBe(true);
    expect(isPlaceholderPath("")).toBe(true);
    expect(isPlaceholderPath("src/items page.tsx")).toBe(true);
  });
  it("accepts real paths", () => {
    expect(isPlaceholderPath("src/pages/Items.tsx")).toBe(false);
    expect(isPlaceholderPath("package.json")).toBe(false);
    expect(isPlaceholderPath("src\items\index.ts")).toBe(false);
    expect(isPlaceholderPath("src/items/")).toBe(false);
  });
});

describe("isPlaceholderCommand", () => {
  it("flags descriptions", () => {
    expect(isPlaceholderCommand("run the items page test suite")).toBe(true);
    expect(isPlaceholderCommand("")).toBe(true);
    expect(isPlaceholderCommand("test items")).toBe(true);
  });
  it("accepts real commands", () => {
    expect(isPlaceholderCommand("npm test -- items")).toBe(false);
    expect(isPlaceholderCommand("npx vitest run src/items.test.ts")).toBe(false);
    expect(isPlaceholderCommand("vitest run")).toBe(false);
    expect(isPlaceholderCommand("  pnpm test")).toBe(false);
    expect(isPlaceholderCommand("node scripts/t.js")).toBe(false);
  });
});
