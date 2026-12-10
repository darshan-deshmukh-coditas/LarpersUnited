import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ItemsPage } from "./ItemsPage.js";

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");

createRoot(root).render(
  <StrictMode>
    <ItemsPage />
  </StrictMode>,
);
