import { SunsetProvider } from "@coditas-ai/sunset-ui";
import "@coditas-ai/sunset-ui/styles.css";
import "@coditas-ai/sunset-ui/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, navigate } from "./App.js";

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");

createRoot(root).render(
  <StrictMode>
    <SunsetProvider theme="light" contrast="aa" navigate={navigate}>
      <App />
    </SunsetProvider>
  </StrictMode>,
);
