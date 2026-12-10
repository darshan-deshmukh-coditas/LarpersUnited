// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ItemsPage } from "./ItemsPage.js";

function mockFetch(names: string[]) {
  const items = names.map((name, i) => ({ id: i + 1, name }));
  return vi.fn(() => Promise.resolve(new Response(JSON.stringify({ items }), { status: 200 })));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ItemsPage", () => {
  it("lists items and reloads them when the button is clicked", async () => {
    const fetchMock = mockFetch(["Alpha", "Beta"]);
    vi.stubGlobal("fetch", fetchMock);

    render(<ItemsPage />);
    expect(await screen.findByText("Alpha")).toBeDefined();
    expect(screen.getByText("Beta")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await screen.findByText("Alpha");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
