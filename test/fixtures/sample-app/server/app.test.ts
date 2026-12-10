import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp, ITEMS } from "./app.js";

describe("GET /api/items", () => {
  it("returns the items as JSON", async () => {
    const res = await request(createApp()).get("/api/items");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: ITEMS });
  });
});
