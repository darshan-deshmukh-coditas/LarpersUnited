/**
 * Broken variants of `sunset-app` (M06.01): `applyPatch(dir, name)` makes one small change in a
 * temp copy, so each test shows one problem.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export type PatchName =
  | "class-name"
  | "mui-import"
  | "raw-color"
  | "arbitrary-value"
  | "token-override"
  | "icon-weight"
  | "no-provider"
  | "no-navigate"
  | "no-base-css"
  | "no-contrast"
  | "wide-element"
  | "tall-dialog"
  | "icon-button-no-label"
  | "skipped-heading"
  | "antd-dependency"
  | "mui-class"
  | "caret-range"
  | "auth-token"
  | "no-npmrc-scope"
  | "styles-twice"
  | "theme-import"
  | "base-off"
  | "no-recharts"
  | "page-error"
  | "sunset-warning"
  | "dark-system-theme";

const read = (dir: string, file: string): string =>
  readFileSync(path.join(dir, file), "utf8").replace(/\r\n/g, "\n");
const write = (dir: string, file: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
/** Replace `from` with `to` in a file. A patch that matches nothing is a bug in the test. */
function edit(dir: string, file: string, from: string, to: string): void {
  const text = read(dir, file);
  if (!text.includes(from)) throw new Error(`patch: "${from}" not found in ${file}`);
  write(dir, file, text.replace(from, to));
}
function editDeps(dir: string, change: (dependencies: Record<string, string>) => void): void {
  const json = JSON.parse(read(dir, "package.json")) as { dependencies: Record<string, string> };
  change(json.dependencies);
  write(
    dir,
    "package.json",
    `${JSON.stringify(json, null, 2)}
`,
  );
}

const HOME = "src/HomePage.tsx";
const MAIN = "src/main.tsx";

const PATCHES: Record<PatchName, (dir: string) => void> = {
  "class-name": (d) => {
    edit(d, HOME, "<Button>Create</Button>", '<Button className="mt-4">Create</Button>');
  },
  "mui-import": (d) => {
    write(
      d,
      "src/Foreign.tsx",
      'import { Button } from "@mui/material";\n\nexport const Foreign = Button;\n',
    );
  },
  "raw-color": (d) => {
    write(d, "src/Color.tsx", 'export const Color = () => <p style={{ color: "#ff0000" }}>Red</p>;\n');
  },
  "arbitrary-value": (d) => {
    write(d, "src/Arbitrary.tsx", 'export const Arbitrary = () => <div className="w-[13px]">x</div>;\n');
  },
  "token-override": (d) => {
    write(
      d,
      "src/Token.tsx",
      'export const Token = () => <div style={{ "--sunset-radius": "0" }}>x</div>;\n',
    );
  },
  "icon-weight": (d) => {
    write(
      d,
      "src/Icon.tsx",
      'import { House } from "@phosphor-icons/react";\n\nexport const Icon = () => <House />;\n',
    );
  },
  "no-provider": (d) => {
    edit(d, MAIN, '<SunsetProvider theme="light" contrast="aa" navigate={navigate}>', "<>");
    edit(d, MAIN, "</SunsetProvider>", "</>");
  },
  "no-navigate": (d) => {
    edit(d, MAIN, " navigate={navigate}", "");
  },
  "no-base-css": (d) => {
    edit(d, MAIN, 'import "@coditas-ai/sunset-ui/base.css";\n', "");
  },
  "no-contrast": (d) => {
    edit(d, MAIN, ' contrast="aa"', "");
  },
  "wide-element": (d) => {
    edit(d, HOME, "<Section", "<div style={{ width: 600, height: 8 }} />\n      <Section");
  },
  "tall-dialog": (d) => {
    const filler = Array.from({ length: 30 }, (_, i) => `<p>Field ${String(i)}</p>`).join("\n            ");
    edit(d, HOME, "<p>Name it and confirm.</p>", `<p>Name it and confirm.</p>\n            ${filler}`);
  },
  "icon-button-no-label": (d) => {
    edit(
      d,
      HOME,
      "<p>Create a project",
      '<Button square>\n          <svg width="16" height="16" aria-hidden="true">\n            <circle cx="8" cy="8" r="6" />\n          </svg>\n        </Button>\n        <p>Create a project',
    );
  },
  "skipped-heading": (d) => {
    edit(d, HOME, '<Section title="Actions">', '<Section title="Actions" level={4}>');
  },
  "antd-dependency": (d) => {
    editDeps(d, (deps) => {
      deps.antd = "5.0.0";
    });
  },
  "mui-class": (d) => {
    edit(d, HOME, "<Section", '<div className="MuiButton-root">Legacy</div>\n      <Section');
  },
  "caret-range": (d) => {
    editDeps(d, (deps) => {
      deps["@coditas-ai/sunset-ui"] = "^0.18.0";
    });
  },
  "auth-token": (d) => {
    write(
      d,
      ".npmrc",
      "@coditas-ai:registry=https://npm.therixai.com/\n//npm.therixai.com/:_authToken=abc123\n",
    );
  },
  "no-npmrc-scope": (d) => {
    write(d, ".npmrc", "");
  },
  "styles-twice": (d) => {
    edit(
      d,
      MAIN,
      'import "@coditas-ai/sunset-ui/styles.css";\n',
      'import "@coditas-ai/sunset-ui/styles.css";\nimport "@coditas-ai/sunset-ui/styles.css";\n',
    );
  },
  "theme-import": (d) => {
    edit(
      d,
      MAIN,
      'import "@coditas-ai/sunset-ui/base.css";',
      'import "@coditas-ai/sunset-ui/base.css";\nimport "@coditas-ai/sunset-ui/themes/violet.css";',
    );
  },
  "base-off": (d) => {
    edit(d, HOME, "<Page>", '<div data-sunset-base="off">\n      <Page>');
    edit(d, HOME, "</Page>", "</Page>\n    </div>");
  },
  "no-recharts": (d) => {
    editDeps(d, (deps) => {
      Reflect.deleteProperty(deps, "recharts");
    });
  },
  "page-error": (d) => {
    edit(
      d,
      HOME,
      "export function HomePage() {",
      'window.setTimeout(() => {\n  throw new Error("boom");\n}, 50);\n\nexport function HomePage() {',
    );
  },
  "sunset-warning": (d) => {
    edit(
      d,
      HOME,
      "export function HomePage() {",
      'console.warn("[sunset-ui] <Button> doesn\'t accept className; dropped.");\n\nexport function HomePage() {',
    );
  },
  "dark-system-theme": (d) => {
    edit(d, MAIN, 'theme="light"', 'theme="system"');
  },
};

export function applyPatch(dir: string, name: PatchName): void {
  if (!existsSync(dir)) throw new Error(`patch: ${dir} does not exist`);
  PATCHES[name](dir);
}
