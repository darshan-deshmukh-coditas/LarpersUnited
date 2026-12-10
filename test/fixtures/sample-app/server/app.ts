import express from "express";

export interface Item {
  id: number;
  name: string;
}

export const ITEMS: readonly Item[] = [
  { id: 1, name: "Alpha" },
  { id: 2, name: "Beta" },
  { id: 3, name: "Gamma" },
];

export function createApp(staticDir?: string): express.Express {
  const app = express();
  app.get("/api/items", (_req, res) => {
    res.json({ items: ITEMS });
  });
  if (staticDir) app.use(express.static(staticDir));
  return app;
}
