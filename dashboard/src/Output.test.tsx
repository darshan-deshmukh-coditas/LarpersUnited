import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Fetcher, RunOutput } from "./api";
import { OutputTab } from "./Output";

afterEach(cleanup);

const output = (over: Partial<RunOutput> = {}): RunOutput => ({
  branch: "factory/r1",
  exists: true,
  base: "main",
  merged: false,
  commits: [],
  files: [],
  artifacts: [],
  ...over,
});

const fetcherFor =
  (out: () => RunOutput): Fetcher =>
  (url) => {
    if (url.includes("/api/output")) return Promise.resolve(out());
    if (url.includes("/api/spec")) return Promise.resolve({ exists: false, markdown: "", criteria: [] });
    return Promise.resolve({ written: false, markdown: "" });
  };

describe("Output tab: Merge into main", () => {
  it("offers the merge for an unmerged branch, posts it, then reloads the branch state", async () => {
    let merged = false;
    const poster = vi.fn(() => {
      merged = true;
      return Promise.resolve({});
    });
    render(<OutputTab runId="r1" fetcher={fetcherFor(() => output({ merged }))} poster={poster} />);
    fireEvent.click(await screen.findByRole("button", { name: "Merge into main" }));
    await waitFor(() => expect(poster).toHaveBeenCalledWith("/api/runs/r1/merge", {}));
    expect(await screen.findByText("Merged into main")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Merge into main" })).toBeNull();
  });

  it("shows the server's reason when the merge is refused", async () => {
    const poster = vi.fn(() => Promise.reject(new Error("main has moved since the run started")));
    render(<OutputTab runId="r1" fetcher={fetcherFor(() => output())} poster={poster} />);
    fireEvent.click(await screen.findByRole("button", { name: "Merge into main" }));
    expect((await screen.findByRole("alert")).textContent).toContain("main has moved since the run started");
    expect(screen.getByRole("button", { name: "Merge into main" })).toBeTruthy();
  });

  it("offers nothing when the branch is already merged or does not exist", async () => {
    const poster = vi.fn();
    const { unmount } = render(
      <OutputTab runId="r1" fetcher={fetcherFor(() => output({ merged: true }))} poster={poster} />,
    );
    await screen.findByText("Merged into main");
    expect(screen.queryByRole("button", { name: "Merge into main" })).toBeNull();
    unmount();
    render(<OutputTab runId="r1" fetcher={fetcherFor(() => output({ exists: false }))} poster={poster} />);
    await screen.findByText("No branch yet");
    expect(screen.queryByRole("button", { name: "Merge into main" })).toBeNull();
  });
});
