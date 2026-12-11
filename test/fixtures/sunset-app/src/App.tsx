import { Link } from "@coditas-ai/sunset-ui/button";
import { useSyncExternalStore } from "react";
import { AboutPage } from "./AboutPage.js";
import { HomePage } from "./HomePage.js";

/** A tiny history router, so the provider can be given a `navigate` that never reloads the page. */
export function navigate(to: string): void {
  window.history.pushState({}, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
  };
}

export function App() {
  const path = useSyncExternalStore(subscribe, () => window.location.pathname);
  return (
    <>
      <nav aria-label="Main">
        <Link href="/">Home</Link> <Link href="/about">About</Link>
      </nav>
      {path === "/about" ? <AboutPage /> : <HomePage />}
    </>
  );
}
