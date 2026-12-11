import { createContext, createElement as h, useContext, useEffect, useState } from "react";

const Context = createContext(null);

/** The provider's value, or null outside one. */
export function useMaybeSunsetContext() {
  return useContext(Context);
}

export function useSunsetContext(who) {
  const value = useContext(Context);
  if (value === null) {
    throw new Error(`[sunset-ui] <${who}> must be rendered inside <SunsetProvider>.`);
  }
  return value;
}

/** Only for use inside a provider: where overlays render. */
export function useSunsetPortalContainer() {
  return useSunsetContext("useSunsetPortalContainer").container;
}

export function useSunsetNavigate() {
  return useContext(Context)?.navigate;
}

function useSystemDark(enabled) {
  const [dark, setDark] = useState(
    () => enabled && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    if (!enabled || typeof matchMedia !== "function") return undefined;
    const query = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDark(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [enabled]);
  return dark;
}

export function SunsetProvider({ theme = "system", contrast, navigate, children }) {
  const [container, setContainer] = useState(null);
  const systemDark = useSystemDark(theme === "system");
  const resolved = theme === "dark" || (theme === "system" && systemDark) ? "dark" : "light";
  return h(
    Context.Provider,
    { value: { container, navigate, theme: resolved } },
    h(
      "div",
      { className: "sunset-root", "data-sunset-theme": resolved, "data-contrast": contrast ?? "default" },
      children,
      h("div", { "data-sunset-portal": "", ref: setContainer }),
    ),
  );
}
