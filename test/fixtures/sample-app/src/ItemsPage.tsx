import { useCallback, useEffect, useState } from "react";

interface Item {
  id: number;
  name: string;
}

type Status = "loading" | "ready" | "error";

export function ItemsPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [status, setStatus] = useState<Status>("loading");

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const res = await fetch("/api/items");
      if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
      const body = (await res.json()) as { items: Item[] };
      setItems(body.items);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main>
      <h1>Items</h1>
      <button type="button" onClick={() => void load()}>
        Reload
      </button>
      {status === "loading" && <p>Loading…</p>}
      {status === "error" && <p role="alert">Could not load items.</p>}
      {status === "ready" && items.length === 0 && <p>No items yet.</p>}
      <ul>
        {items.map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
      </ul>
    </main>
  );
}
