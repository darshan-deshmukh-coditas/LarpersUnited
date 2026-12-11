import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import type { DashboardSnapshot, FactoryEvent, ModelRow } from "./api";

const snapshot: DashboardSnapshot = {
  status: {
    team: "larpers",
    time: "2026-12-11T10:00:00Z",
    task: { index: 3, total: 9, title: "Add login" },
    station: "build",
    tests: { passing: 7, total: 10, source: "gate" },
    commits: 4,
    costUsd: 1.5,
    stuckOn: "",
    detail: {
      perModel: [{ model: "gpt-x", calls: 12, tokens: 3400, r429: 3 }],
      minutesPerStation: { build: 12 },
    },
  },
  text: "STATUS BLOCK: build 3/9 Add login",
  cards: [
    { id: "C-7", title: "Wire login form", status: "running", station: "build", model: "gpt-x", attempts: 2 },
    { id: "C-2", title: "Write spec", status: "done", station: "specify", attempts: 1 },
  ],
  questions: [
    { id: "q1", text: "Should sessions expire after 30 minutes?", station: "specify", askedAt: "2026-12-11T09:00:00Z" },
  ],
  testTrend: [
    { ts: "2026-12-11T09:30:00Z", passing: 5, total: 10, source: "gate" },
    { ts: "2026-12-11T09:50:00Z", passing: 7, total: 10, source: "integration" },
  ],
  cost: {
    totalUsd: 1.5,
    byModel: [{ name: "gpt-x", calls: 12, tokensIn: 2000, tokensOut: 1400, minutes: 6.5 }],
    byStation: [{ name: "build", calls: 9, tokensIn: 1500, tokensOut: 900, minutes: 12 }],
  },
};

const models: ModelRow[] = [
  { model: "gpt-x", provider: "openai", calls: 12, tokens: 3400, r429: 3, budgetLeft: 88 },
  { model: "local-llm", calls: 2, tokens: 100, r429: 0 },
];

const events: FactoryEvent[] = [
  { ts: "2026-12-11T09:59:00Z", runId: "r1", station: "build", cardId: "C-7", type: "card.started", data: {} },
];

afterEach(cleanup);

describe("M13.T15 dashboard", () => {
  it("renders the six read-only panels from fixture data", async () => {
    const fetcher = vi.fn(async (url: string): Promise<unknown> => {
      if (url === "/api/snapshot") return snapshot;
      if (url === "/api/models") return models;
      if (url.startsWith("/api/events")) return url.includes("since=") ? [] : events;
      throw new Error(`unexpected url ${url}`);
    });

    const { container } = render(<App fetcher={fetcher} pollMs={60_000} />);

    await screen.findByText("STATUS BLOCK: build 3/9 Add login");

    const labels = ["Pipeline lane", "Log tail", "Models", "Test trend", "Open questions", "Cost"];
    for (const label of labels) {
      expect(screen.getByRole("region", { name: label })).toBeTruthy();
    }

    // Pipeline lane: card sits in its station column.
    const lane = screen.getByRole("region", { name: "Pipeline lane" });
    expect(within(lane).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "understand", "specify", "plan", "build", "test", "review", "deploy", "watch",
    ]);
    const buildCol = within(lane).getByRole("list", { name: "build cards" });
    expect(within(buildCol).getByText("Wire login form")).toBeTruthy();
    const specCol = within(lane).getByRole("list", { name: "specify cards" });
    expect(within(specCol).getByText("Write spec")).toBeTruthy();
    expect(within(specCol).queryByText("Wire login form")).toBeNull();

    // Log tail: event line.
    const log = screen.getByRole("region", { name: "Log tail" });
    await waitFor(() => expect(within(log).getByText(/card\.started/)).toBeTruthy());
    expect(within(log).getByText(/C-7/)).toBeTruthy();

    // Models: 429 count and budget, with a dash when budget is absent.
    const modelsPanel = screen.getByRole("region", { name: "Models" });
    const gptRow = modelsPanel.querySelector('tr[data-model="gpt-x"]') as HTMLElement;
    expect(gptRow.querySelector('[data-col="r429"]')?.textContent).toBe("3");
    expect(within(gptRow).getByText("88")).toBeTruthy();
    const localRow = modelsPanel.querySelector('tr[data-model="local-llm"]') as HTMLElement;
    expect(within(localRow).getByText("\u2014")).toBeTruthy();

    // Test trend point.
    const trend = screen.getByRole("region", { name: "Test trend" });
    expect(within(trend).getByText(/7\/10/)).toBeTruthy();
    expect(within(trend).getByText(/5\/10/)).toBeTruthy();

    // Open questions: text and the CLI command.
    const qs = screen.getByRole("region", { name: "Open questions" });
    expect(within(qs).getByText(/Should sessions expire after 30 minutes\?/)).toBeTruthy();
    expect(within(qs).getByText('factory answer q1 "<text>"')).toBeTruthy();

    // Cost total and per-model/per-station rows.
    const cost = screen.getByRole("region", { name: "Cost" });
    expect(within(cost).getByTestId("cost-total").textContent).toBe("$1.50");
    expect(within(cost).getByText("6.5")).toBeTruthy();
    expect(within(cost).getAllByText("build").length).toBeGreaterThan(0);

    // Read-only: no controls that could change the run.
    expect(container.querySelectorAll("button, input, textarea, select, form").length).toBe(0);

    // Only GET-able /api/ URLs were requested (the fetcher takes a URL only, no method/body).
    expect(fetcher).toHaveBeenCalled();
    for (const call of fetcher.mock.calls) {
      expect(call).toHaveLength(1);
      expect(call[0]).toMatch(/^\/api\/(snapshot|models|events(\?since=.+)?)$/);
    }
  });
});
