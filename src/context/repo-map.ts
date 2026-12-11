/**
 * The repo map (M10, spec §3 "Repo map"): a deterministic ts-morph symbol index of the target.
 *
 * It covers exports, Express routes (method + path + handler file, with `app.use` mount prefixes),
 * Sequelize models, React components and pages, import edges and module folders. It is built once
 * per base commit and cached in `var/map/<repoHash>/symbols.json`, where `repoHash` hashes the HEAD
 * SHA and the lockfile. Planners read it (through `map.md`); the packer uses it for code by tier
 * and the nearest pattern.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Node, Project, SyntaxKind, ts, type SourceFile } from "ts-morph";
import { fileLayer } from "../agents/repo-view.js";
import { FACTORY_ROOT } from "../core/config.js";

export const DEFAULT_MAP_ROOT = path.join(FACTORY_ROOT, "var", "map");

/** What a file is, for the nearest pattern (§3: route, service, page, table, test ...). */
export type FileKind = NonNullable<ReturnType<typeof fileLayer>> | "test";

export interface MapFile {
  /** Repo-relative, forward slashes. */
  path: string;
  kind?: FileKind;
  lines: number;
}

export interface MapSymbol {
  /** `<file>#<name>`. */
  id: string;
  name: string;
  file: string;
  kind: "function" | "class" | "variable" | "interface" | "type" | "enum";
  exported: boolean;
  /** 1-based, inclusive. */
  startLine: number;
  endLine: number;
}

export interface MapRoute {
  method: string;
  /** Mount prefix + path as written (`/api/users/:id`). */
  path: string;
  file: string;
  line: number;
}

export interface MapModel {
  name: string;
  file: string;
}

export interface MapComponent {
  name: string;
  file: string;
  page: boolean;
}

export interface MapModule {
  name: string;
  dir: string;
  files: string[];
}

export interface RepoMap {
  repoHash: string;
  files: MapFile[];
  symbols: MapSymbol[];
  routes: MapRoute[];
  models: MapModel[];
  components: MapComponent[];
  /** `from` imports `to`. */
  edges: { from: string; to: string }[];
  modules: MapModule[];
}

export interface RepoMapOptions {
  /** Cache root; default `var/map`. */
  cacheDir?: string;
  /** Called once per ts-morph parse (tests prove the cache is used). */
  onParse?: () => void;
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".factory",
  "dist",
  "dist-server",
  "coverage",
  "var",
  "build",
]);
const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"];
const ROUTE_METHODS = new Set(["get", "post", "put", "patch", "delete"]);
const ROUTER_NAME = /(^app$|router$)/i;

const posix = (p: string): string => p.replace(/\\/g, "/");

/** HEAD SHA plus the lockfile hash, as 16 hex chars. */
export function repoHash(target: string): string {
  let head = "no-git";
  try {
    head = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: target,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  } catch {
    /* not a git repo: the lockfile alone keys the cache */
  }
  const hash = createHash("sha256").update(head);
  for (const lock of LOCKFILES) {
    const file = path.join(target, lock);
    if (existsSync(file)) hash.update(lock).update(readFileSync(file));
  }
  return hash.digest("hex").slice(0, 16);
}

export function mapDir(target: string, options: RepoMapOptions = {}): string {
  return path.join(options.cacheDir ?? DEFAULT_MAP_ROOT, repoHash(target));
}

/** Build the map, or load it from the cache when this commit was mapped before. */
export function buildRepoMap(target: string, options: RepoMapOptions = {}): Promise<RepoMap> {
  const hash = repoHash(target);
  const dir = path.join(options.cacheDir ?? DEFAULT_MAP_ROOT, hash);
  const file = path.join(dir, "symbols.json");
  if (existsSync(file)) {
    try {
      return Promise.resolve(JSON.parse(readFileSync(file, "utf8")) as RepoMap);
    } catch {
      /* a corrupt cache is rebuilt */
    }
  }
  options.onParse?.();
  const map = parseRepo(target, hash);
  mkdirSync(dir, { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(map));
  renameSync(temp, file);
  return Promise.resolve(map);
}

/** The exact text of one symbol (`<file>#<name>`), read from `root` (the target or a worktree). */
export function symbolSource(map: RepoMap, symbolId: string, root: string): string {
  const symbol = map.symbols.find((s) => s.id === symbolId);
  if (!symbol) throw new Error(`Unknown symbol ${symbolId}`);
  const lines = readFileSync(path.join(root, symbol.file), "utf8").split(/\r?\n/);
  return lines.slice(symbol.startLine - 1, symbol.endLine).join("\n");
}

/** Files that `file` imports or that import it, up to `hops` steps away. `file` itself is left out. */
export function neighbours(map: RepoMap, file: string, hops = 1): string[] {
  const start = posix(file);
  const seen = new Set([start]);
  let frontier = [start];
  for (let hop = 0; hop < hops; hop += 1) {
    const next: string[] = [];
    for (const current of frontier) {
      for (const edge of map.edges) {
        const other = edge.from === current ? edge.to : edge.to === current ? edge.from : undefined;
        if (other !== undefined && !seen.has(other)) {
          seen.add(other);
          next.push(other);
        }
      }
    }
    frontier = next;
  }
  seen.delete(start);
  return [...seen].sort();
}

/** The kind of a file: test, or the layer M07 guesses from its path. */
export function fileKind(file: string): FileKind | undefined {
  const f = posix(file);
  if (/\.(test|spec)\.[a-z]+$/i.test(f) || /(^|\/)__tests__\//.test(f)) return "test";
  return fileLayer(f);
}

/** The module a file belongs to: `<...>/modules/<name>` or `<...>/features/<Name>`, else `src/<dir>`. */
export function moduleOf(file: string): { name: string; dir: string } | undefined {
  const f = posix(file);
  const grouped = /^(.*?(?:^|\/)(?:modules|features))\/([^/]+)\//.exec(f);
  if (grouped?.[1] !== undefined && grouped[2] !== undefined) {
    return { name: grouped[2], dir: `${grouped[1]}/${grouped[2]}` };
  }
  const src = /^(.*?(?:^|\/)src)\/([^/]+)\//.exec(f);
  if (src?.[1] !== undefined && src[2] !== undefined) return { name: src[2], dir: `${src[1]}/${src[2]}` };
  return undefined;
}

function findTsconfigs(target: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 4) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith("."))
          walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.name === "tsconfig.json") {
        found.push(path.join(dir, entry.name));
      }
    }
  };
  walk(target, 0);
  return found.sort();
}

function loadSourceFiles(target: string): SourceFile[] {
  const byPath = new Map<string, SourceFile>();
  const configs = findTsconfigs(target);
  const inRepo = (sf: SourceFile): boolean => {
    const rel = posix(path.relative(target, sf.getFilePath()));
    return (
      !rel.startsWith("..") && !rel.split("/").some((part) => SKIP_DIRS.has(part)) && !rel.endsWith(".d.ts")
    );
  };
  const add = (project: Project): void => {
    for (const sf of project.getSourceFiles()) {
      if (inRepo(sf) && SOURCE_FILE.test(sf.getFilePath())) byPath.set(sf.getFilePath(), sf);
    }
  };
  for (const config of configs) {
    try {
      add(new Project({ tsConfigFilePath: config, skipFileDependencyResolution: true }));
    } catch {
      /* a broken tsconfig: its files are picked up by the glob below */
    }
  }
  if (byPath.size === 0) {
    const project = new Project({ compilerOptions: { allowJs: true, jsx: ts.JsxEmit.ReactJSX } });
    project.addSourceFilesAtPaths([
      posix(path.join(target, "**/*.{ts,tsx,js,jsx,mjs,cjs}")),
      `!${posix(path.join(target, "**/node_modules/**"))}`,
    ]);
    add(project);
  }
  return [...byPath.values()];
}

function parseRepo(target: string, hash: string): RepoMap {
  const sources = loadSourceFiles(target);
  const rel = (sf: SourceFile): string => posix(path.relative(target, sf.getFilePath()));

  const files: MapFile[] = [];
  const symbols: MapSymbol[] = [];
  const routes: (MapRoute & { routerName: string })[] = [];
  const mounts: { prefix: string; routerName: string; routerFile: string | undefined }[] = [];
  const models: MapModel[] = [];
  const components: MapComponent[] = [];
  const edges = new Map<string, { from: string; to: string }>();

  for (const sf of sources) {
    const file = rel(sf);
    const kind = fileKind(file);
    files.push({ path: file, ...(kind === undefined ? {} : { kind }), lines: sf.getEndLineNumber() });

    // Imports, and which file each imported name comes from (for router mounts).
    const importedFrom = new Map<string, string>();
    for (const decl of sf.getImportDeclarations()) {
      const to = decl.getModuleSpecifierSourceFile();
      if (!to || !sources.includes(to)) continue;
      const toFile = rel(to);
      edges.set(`${file}>${toFile}`, { from: file, to: toFile });
      for (const named of decl.getNamedImports())
        importedFrom.set(named.getAliasNode()?.getText() ?? named.getName(), toFile);
      const def = decl.getDefaultImport();
      if (def) importedFrom.set(def.getText(), toFile);
    }

    collectSymbols(sf, file, symbols);
    if (/\.(tsx|jsx)$/.test(file)) collectComponents(sf, file, components);

    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const method = callee.getName();
      const object = callee.getExpression().getText();
      const args = call.getArguments();
      const first = args[0];

      if (ROUTE_METHODS.has(method) && ROUTER_NAME.test(object) && first && Node.isStringLiteral(first)) {
        routes.push({
          method: method.toUpperCase(),
          path: first.getLiteralValue(),
          file,
          line: call.getStartLineNumber(),
          routerName: object,
        });
      } else if (method === "use" && ROUTER_NAME.test(object) && first && Node.isStringLiteral(first)) {
        const routerArg = args[1];
        if (routerArg && Node.isIdentifier(routerArg)) {
          mounts.push({
            prefix: first.getLiteralValue(),
            routerName: routerArg.getText(),
            routerFile: importedFrom.get(routerArg.getText()) ?? file,
          });
        }
      } else if (method === "init" && args.length >= 2 && /sequelize/.test(args[1]?.getText() ?? "")) {
        models.push({ name: object, file });
      } else if (method === "define" && first && Node.isStringLiteral(first) && /sequelize/i.test(object)) {
        models.push({ name: first.getLiteralValue(), file });
      }
    }
  }

  const prefixed: MapRoute[] = routes.map(({ routerName, ...route }) => {
    const mount = mounts.find((m) => m.routerName === routerName && m.routerFile === route.file);
    return mount ? { ...route, path: joinPath(mount.prefix, route.path) } : route;
  });

  const moduleMap = new Map<string, MapModule>();
  for (const f of files) {
    const mod = moduleOf(f.path);
    if (!mod) continue;
    const entry = moduleMap.get(mod.dir) ?? { ...mod, files: [] };
    entry.files.push(f.path);
    moduleMap.set(mod.dir, entry);
  }

  const byFile = <T extends { file: string }>(a: T, b: T): number => a.file.localeCompare(b.file);
  return {
    repoHash: hash,
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
    symbols: symbols.sort((a, b) => byFile(a, b) || a.startLine - b.startLine),
    routes: prefixed.sort((a, b) => byFile(a, b) || a.line - b.line),
    models: models.sort(byFile),
    components: components.sort(byFile),
    edges: [...edges.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)),
    modules: [...moduleMap.values()].sort((a, b) => a.dir.localeCompare(b.dir)),
  };
}

function joinPath(prefix: string, sub: string): string {
  return `${prefix.replace(/\/+$/, "")}/${sub.replace(/^\/+/, "")}`;
}

/** The two line getters every ts-morph node has (a structural type keeps lint happy). */
type Lines = Pick<Node, "getStartLineNumber" | "getEndLineNumber">;

function collectSymbols(sf: SourceFile, file: string, out: MapSymbol[]): void {
  const push = (name: string | undefined, kind: MapSymbol["kind"], node: Lines, exported: boolean): void => {
    if (name === undefined) return;
    out.push({
      id: `${file}#${name}`,
      name,
      file,
      kind,
      exported,
      startLine: node.getStartLineNumber(),
      endLine: node.getEndLineNumber(),
    });
  };
  const named = [
    ["function", SyntaxKind.FunctionDeclaration],
    ["class", SyntaxKind.ClassDeclaration],
    ["interface", SyntaxKind.InterfaceDeclaration],
    ["type", SyntaxKind.TypeAliasDeclaration],
    ["enum", SyntaxKind.EnumDeclaration],
  ] as const;
  for (const statement of sf.getStatements()) {
    for (const [kind, syntax] of named) {
      const decl = statement.asKind(syntax);
      if (decl) push(decl.getName(), kind, decl, decl.isExported());
    }
    const variables = statement.asKind(SyntaxKind.VariableStatement);
    if (variables) {
      for (const decl of variables.getDeclarations()) {
        push(decl.getName(), "variable", variables, variables.isExported());
      }
    }
  }
}

const PAGE_FILE = /(Page\.(tsx|jsx)$|(^|\/)pages\/)/;

function collectComponents(sf: SourceFile, file: string, out: MapComponent[]): void {
  const hasJsx = (node: Pick<Node, "getFirstDescendant">): boolean =>
    node.getFirstDescendant(
      (d) => Node.isJsxElement(d) || Node.isJsxSelfClosingElement(d) || Node.isJsxFragment(d),
    ) !== undefined;
  const page = PAGE_FILE.test(file);
  for (const fn of sf.getFunctions()) {
    const name = fn.getName();
    if (name !== undefined && /^[A-Z]/.test(name) && hasJsx(fn)) out.push({ name, file, page });
  }
  for (const decl of sf.getVariableDeclarations()) {
    const init = decl.getInitializer();
    const name = decl.getName();
    if (
      /^[A-Z]/.test(name) &&
      init &&
      (Node.isArrowFunction(init) || Node.isFunctionExpression(init)) &&
      hasJsx(init)
    ) {
      out.push({ name, file, page });
    }
  }
}
