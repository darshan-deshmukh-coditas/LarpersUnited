#!/usr/bin/env node
/**
 * A local stand-in for the organisers' Factory Floor server, for rehearsals.
 *
 *   node tools/floor-mock/server.mjs            (port 8787, any token accepted)
 *   PORT=8787 MOCK_TOKEN=ft_test node tools/floor-mock/server.mjs   (token checked)
 *
 * Receives, checks and shows three streams:
 *   POST /v1/events   Factory Floor messages (pipeline / heartbeat / done), checked like the real
 *                     server: 401 bad token, 429 over 30 a minute, 202 + "problems" for bad fields.
 *   POST /logs        the verbose log shipper (LOG_POST_URL), json-array or jsonl.
 *   POST /watchdog    the heartbeat watchdog's checks (FACTORY_WATCHDOG_POST_URL).
 * Every message is also scanned for leaks (secret-looking tokens, emails, and any word in
 * MOCK_LEAK_WORDS, base64 list built in below) and flagged red if one is found.
 *
 *   GET /             the live page: tile (stage n/m, status, STALLED after 3 min, DONE), the event
 *                     feed, the log feed and the watchdog checks, all streaming.
 *   GET /api/state    everything as JSON.
 *
 * Each message is printed to this console as one line, and appended to tools/floor-mock/received/.
 * No dependencies: plain Node 22.
 */
import { createServer } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT ?? 8787);
const TOKEN = process.env.MOCK_TOKEN?.trim() || undefined;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "received");
mkdirSync(OUT, { recursive: true });

// Words that must never leave the factory. Base64 so this file does not contain them.
const LEAK_WORDS = [
  ...["Y29kaXRhcw==", "Y29kaXNvYw=="].map((b) => Buffer.from(b, "base64").toString("utf8")),
  ...(process.env.MOCK_LEAK_WORDS ?? "")
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean),
];
const LEAK_PATTERNS = [
  {
    name: "word",
    re: new RegExp(LEAK_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i"),
  },
  { name: "email", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/ },
  { name: "github token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/ },
  {
    name: "api key",
    re: /\bsk-[A-Za-z0-9_-]{16,}|\bnvapi-[A-Za-z0-9_-]{20,}|\bgsk_[A-Za-z0-9]{20,}|\bAIza[0-9A-Za-z_-]{30,}|\bllm_[A-Za-z0-9_-]{12,}/,
  },
  { name: "bearer", re: /\bBearer\s+[A-Za-z0-9\-._~+/]{12,}/i },
  { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\./ },
];
function leaks(text) {
  return LEAK_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.name);
}

const STATUSES = ["working", "blocked", "waiting_on_human", "done"];
const TYPES = ["heartbeat", "pipeline", "stage_change", "human_intervention", "artifact", "done"];
const MAX = 3000;

const team = {
  stages: [],
  stage: undefined,
  status: undefined,
  now: undefined,
  progress: undefined,
  tests: undefined,
  agents_active: undefined,
  human_interventions: undefined,
  links: undefined,
  usage: undefined,
  lastAt: undefined,
  doneAt: undefined,
  doneMessage: undefined,
  count: 0,
};
const events = [];
const logs = [];
const checks = [];
const recent = []; // timestamps for the rate limit
const clients = new Set();

function push(list, item) {
  list.push(item);
  if (list.length > MAX) list.splice(0, list.length - MAX);
}

function broadcast(kind, item) {
  const data = `event: ${kind}\ndata: ${JSON.stringify(item)}\n\n`;
  for (const res of clients) res.write(data);
}

function save(file, item) {
  try {
    appendFileSync(path.join(OUT, file), `${JSON.stringify(item)}\n`);
  } catch {
    /* best effort */
  }
}

const time = () => new Date().toLocaleTimeString("en-GB", { hour12: false });
const c = {
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  dim: "\x1b[2m",
  off: "\x1b[0m",
};

/** On restart, reload what was received (so the page keeps its history). Call after the lists exist. */
function reload() {
  for (const [file, list] of [
    ["events.jsonl", events],
    ["logs.jsonl", logs],
    ["watchdog.jsonl", checks],
  ]) {
    const full = path.join(OUT, file);
    if (!existsSync(full)) continue;
    for (const line of readFileSync(full, "utf8").split("\n").slice(-MAX)) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        push(list, item);
        if (list === events && item.code === 202 && item.body) apply(item.body);
      } catch {
        /* skip a torn line */
      }
    }
  }
}

function validate(body) {
  const problems = [];
  if (!TYPES.includes(body.type)) problems.push(`type must be one of ${TYPES.join(", ")}`);
  if (body.stages !== undefined) {
    if (!Array.isArray(body.stages) || body.stages.length < 1 || body.stages.length > 20)
      problems.push("stages: 1 to 20 names");
    else {
      if (body.stages.some((s) => typeof s !== "string" || s.length > 30))
        problems.push("stages: each up to 30 characters");
      if (new Set(body.stages.map((s) => String(s).toLowerCase())).size !== body.stages.length)
        problems.push("stages: no repeats");
    }
  }
  const stages = body.stages ?? team.stages;
  if (
    body.stage !== undefined &&
    !stages.map((s) => s.toLowerCase()).includes(String(body.stage).toLowerCase())
  )
    problems.push(`stage "${body.stage}" is not in your stages`);
  if (body.status !== undefined && !STATUSES.includes(body.status))
    problems.push(`status must be one of ${STATUSES.join(", ")}`);
  if (body.now !== undefined && String(body.now).length > 200) problems.push("now: max 200 characters");
  if (body.links && Object.keys(body.links).length > 5) problems.push("links: up to 5");
  return problems;
}

function apply(body) {
  for (const key of [
    "stages",
    "stage",
    "status",
    "now",
    "progress",
    "tests",
    "agents_active",
    "human_interventions",
    "links",
    "usage",
  ]) {
    if (body[key] !== undefined) team[key] = body[key];
  }
  if (body.type === "done") {
    team.status = "done";
    if (!team.doneAt) team.doneAt = new Date().toISOString();
    team.doneMessage = body.message;
  } else if (body.status === "working" && team.doneAt) {
    team.doneAt = undefined; // the guide: working after done clears the finish time
  }
  team.lastAt = new Date().toISOString();
  team.count += 1;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
}

async function onEvent(req, res) {
  const auth = req.headers.authorization ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || (TOKEN && token !== TOKEN)) {
    console.log(`${c.red}${time()} 401 /v1/events  token ${token ? "wrong" : "missing"}${c.off}`);
    return send(res, 401, { error: "token missing or wrong" });
  }
  const nowMs = Date.now();
  while (recent.length && nowMs - recent[0] > 60_000) recent.shift();
  if (recent.length >= 30) {
    console.log(`${c.red}${time()} 429 /v1/events  over 30 a minute${c.off}`);
    return send(res, 429, { error: "too many messages: 30 a minute" });
  }
  recent.push(nowMs);
  let raw;
  try {
    raw = await readBody(req, 32 * 1024);
  } catch {
    return send(res, 400, { problems: ["body over 32 KB"] });
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    console.log(`${c.red}${time()} 400 /v1/events  not JSON${c.off}`);
    return send(res, 400, { problems: ["body is not JSON"] });
  }
  const problems = validate(body);
  const leaked = leaks(JSON.stringify({ ...body, links: undefined }));
  if (problems.length === 0) apply(body);
  const item = { at: new Date().toISOString(), body, problems, leaked, code: problems.length ? 400 : 202 };
  push(events, item);
  save("events.jsonl", item);
  broadcast("floor", item);
  broadcast("team", team);
  const colour = problems.length || leaked.length ? c.red : body.type === "done" ? c.green : c.cyan;
  const prog = body.progress ? ` ${body.progress.done}/${body.progress.total}` : "";
  const tests = body.tests ? ` tests ${body.tests.passed}✓ ${body.tests.failed}✗` : "";
  console.log(
    `${colour}${time()} ${item.code} ${String(body.type).padEnd(9)} ${body.stage ?? ""} ${body.status ?? ""}${prog}${tests}  ${body.now ?? body.message ?? ""}${c.off}` +
      (problems.length ? `\n    ${c.red}problems: ${problems.join("; ")}${c.off}` : "") +
      (leaked.length ? `\n    ${c.red}LEAK: ${leaked.join(", ")}${c.off}` : ""),
  );
  return send(res, item.code, {
    ok: problems.length === 0,
    stage: team.stage,
    status: team.status,
    stages: team.stages,
    problems,
  });
}

async function onLogs(req, res) {
  let raw;
  try {
    raw = await readBody(req, 20 * 1024 * 1024);
  } catch {
    return send(res, 413, { error: "too large" });
  }
  let lines = [];
  try {
    const parsed = JSON.parse(raw);
    lines = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    lines = raw
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return { msg: l };
        }
      });
  }
  for (const line of lines) {
    const text = JSON.stringify(line);
    const item = { at: new Date().toISOString(), line, leaked: leaks(text) };
    push(logs, item);
    save("logs.jsonl", item);
    broadcast("log", item);
    if (item.leaked.length)
      console.log(
        `${c.red}${time()} LEAK in log line ${line.seq ?? ""} (${line.kind ?? ""}): ${item.leaked.join(", ")}${c.off}`,
      );
  }
  console.log(
    `${c.dim}${time()} 200 /logs      ${lines.length} log line(s)  last: ${lines.at(-1)?.kind ?? ""} ${String(lines.at(-1)?.msg ?? "").slice(0, 80)}${c.off}`,
  );
  return send(res, 200, { ok: true, received: lines.length });
}

async function onWatchdog(req, res) {
  let raw = "";
  try {
    raw = await readBody(req, 64 * 1024);
  } catch {
    return send(res, 413, {});
  }
  let check;
  try {
    check = JSON.parse(raw);
  } catch {
    return send(res, 400, {});
  }
  const item = { at: new Date().toISOString(), check };
  push(checks, item);
  save("watchdog.jsonl", item);
  broadcast("watchdog", item);
  const colour = check.healthy ? c.green : c.yellow;
  console.log(
    `${colour}${time()} watchdog  ${check.healthy ? "healthy" : "STALE"} last ok ${check.ageSeconds ?? "?"} s ago by ${check.lastOkBy ?? "-"}; reporter ${check.reporterAlive ? "alive" : "DEAD"}${check.actions?.length ? `; did: ${check.actions.join(", ")}` : ""}${c.off}`,
  );
  return send(res, 200, { ok: true });
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (req.method === "POST" && url.pathname === "/v1/events") return void onEvent(req, res);
  if (req.method === "POST" && url.pathname === "/logs") return void onLogs(req, res);
  if (req.method === "POST" && url.pathname === "/watchdog") return void onWatchdog(req, res);
  if (req.method === "GET" && url.pathname === "/api/state")
    return send(res, 200, { team, events, logs: logs.slice(-500), checks });
  if (req.method === "GET" && url.pathname === "/stream") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(
      `event: init\ndata: ${JSON.stringify({ team, events: events.slice(-300), logs: logs.slice(-500), checks: checks.slice(-100) })}\n\n`,
    );
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(PAGE);
  }
  res.writeHead(404);
  res.end();
});

setInterval(() => broadcast("tick", { now: Date.now() }), 5_000);

reload();
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Factory Floor mock on http://127.0.0.1:${PORT}`);
  console.log(`  FACTORY_FLOOR_URL=http://127.0.0.1:${PORT}/v1/events`);
  console.log(`  LOG_POST_URL=http://127.0.0.1:${PORT}/logs`);
  console.log(`  FACTORY_WATCHDOG_POST_URL=http://127.0.0.1:${PORT}/watchdog`);
  console.log(`  token: ${TOKEN ? "checked (MOCK_TOKEN)" : "any non-empty token accepted"}`);
});

const PAGE = /* html */ `<!doctype html>
<html><head><meta charset="utf-8"><title>Factory Floor (local mock)</title>
<style>
  :root { --bg:#f4f4f2; --card:#fff; --ink:#1b1b1f; --mute:#6b6b78; --line:#e4e4e7; --blue:#2563eb; --green:#16a34a; --red:#dc2626; --amber:#d97706; --violet:#7c3aed; }
  * { box-sizing:border-box; }
  body { margin:0; font:13px/1.45 ui-sans-serif,system-ui,Segoe UI,Arial; background:var(--bg); color:var(--ink); }
  header { display:flex; gap:24px; align-items:center; padding:12px 20px; background:var(--card); border-bottom:1px solid var(--line); }
  header h1 { font-size:14px; letter-spacing:.08em; margin:0; }
  .stat b { font-size:18px; display:block; } .stat span { color:var(--mute); font-size:11px; text-transform:uppercase; }
  main { display:grid; grid-template-columns: 360px 1fr 1fr; gap:14px; padding:14px; height:calc(100vh - 62px); }
  .panel { background:var(--card); border:1px solid var(--line); border-radius:10px; display:flex; flex-direction:column; min-height:0; }
  .panel h2 { margin:0; padding:10px 12px; font-size:12px; text-transform:uppercase; letter-spacing:.06em; color:var(--mute); border-bottom:1px solid var(--line); display:flex; justify-content:space-between; }
  .scroll { overflow:auto; flex:1; }
  .tile { margin:12px; padding:14px; border:2px solid var(--blue); border-radius:10px; }
  .tile.stalled { border-color:var(--red); background:#fef2f2; } .tile.done { border-color:var(--green); background:#f0fdf4; }
  .tile.waiting { border-color:var(--violet); } .tile.blocked { border-color:var(--amber); }
  .tile .name { font-weight:700; font-size:15px; } .badge { display:inline-block; padding:1px 8px; border-radius:99px; font-size:11px; font-weight:700; color:#fff; background:var(--blue); }
  .badge.red{background:var(--red)} .badge.green{background:var(--green)} .badge.amber{background:var(--amber)} .badge.violet{background:var(--violet)}
  .bar { height:6px; background:var(--line); border-radius:4px; margin:8px 0; overflow:hidden; } .bar i { display:block; height:100%; background:var(--blue); }
  .kv { display:grid; grid-template-columns: 120px 1fr; gap:3px 8px; margin-top:8px; } .kv div:nth-child(odd){ color:var(--mute); }
  .row { padding:6px 12px; border-bottom:1px solid var(--line); cursor:pointer; } .row:hover { background:#fafafa; }
  .row .t { color:var(--mute); font-variant-numeric:tabular-nums; margin-right:6px; }
  .row.bad { background:#fef2f2; } .row pre { display:none; white-space:pre-wrap; word-break:break-all; background:#f8f8f8; padding:8px; border-radius:6px; margin:6px 0 0; font-size:11px; max-height:400px; overflow:auto; }
  .row.open pre { display:block; }
  .lvl-warn { color:var(--amber); } .lvl-error { color:var(--red); font-weight:600; }
  .kind { font-family:ui-monospace,Consolas,monospace; font-size:11px; background:#eef2ff; padding:0 5px; border-radius:4px; }
  .stages { display:flex; flex-wrap:wrap; gap:4px; margin-top:8px; } .stages span { border:1px solid var(--line); border-radius:4px; padding:0 6px; font-size:11px; color:var(--mute); }
  .stages span.on { background:var(--blue); color:#fff; border-color:var(--blue); }
  input { border:1px solid var(--line); border-radius:6px; padding:3px 6px; font-size:12px; width:160px; }
  .split { display:flex; flex-direction:column; gap:14px; min-height:0; } .split .panel { flex:1; }
</style></head>
<body>
<header>
  <h1>■ FACTORY FLOOR <span style="color:var(--mute);font-weight:400">local mock</span></h1>
  <div class="stat"><b id="s-count">0</b><span>messages</span></div>
  <div class="stat"><b id="s-age">–</b><span>since last</span></div>
  <div class="stat"><b id="s-logs">0</b><span>log lines</span></div>
  <div class="stat"><b id="s-leaks" style="color:var(--green)">0</b><span>leaks found</span></div>
  <div class="stat"><b id="s-tokens">0</b><span>tokens</span></div>
  <div class="stat"><b id="s-human">0</b><span>human touches</span></div>
  <div style="flex:1"></div><div class="stat"><b id="clock">–</b><span>now</span></div>
</header>
<main>
  <div class="split">
    <div class="panel" style="flex:0 1 auto; max-height:45%"><h2>Your tile</h2><div class="scroll" id="tile"></div></div>
    <div class="panel" style="flex:1 1 55%; min-height:320px"><h2>Watchdog checks (every 30 s) <span id="wd-count"></span></h2><div class="scroll" id="checks"></div></div>
  </div>
  <div class="panel"><h2>Sent to the judges (/v1/events) · click a row for the full JSON <span id="ev-count"></span></h2><div class="scroll" id="events"></div></div>
  <div class="panel"><h2>Verbose logs (/logs) <input id="filter" placeholder="filter: kind, text…"></h2><div class="scroll" id="logs"></div></div>
</main>
<script>
const $ = (id) => document.getElementById(id);
let team = {}, leaks = 0, nlogs = 0;
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;" })[c]);
const hhmmss = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour12:false });
function tokens(u){ return (u?.by_model ?? []).reduce((a,m)=>a+(m.input_tokens||0)+(m.output_tokens||0),0); }
function renderTile(){
  const age = team.lastAt ? (Date.now() - Date.parse(team.lastAt))/1000 : Infinity;
  const stalled = team.status !== "done" && age > 180;
  const cls = team.status === "done" ? "done" : stalled ? "stalled" : team.status === "waiting_on_human" ? "waiting" : team.status === "blocked" ? "blocked" : "";
  const badge = team.status === "done" ? '<span class="badge green">DONE</span>' : stalled ? '<span class="badge red">STALLED</span>'
    : team.status === "waiting_on_human" ? '<span class="badge violet">NEEDS HUMAN</span>' : team.status === "blocked" ? '<span class="badge amber">BLOCKED</span>'
    : team.status ? '<span class="badge">LIVE</span>' : '<span class="badge red">NO DATA</span>';
  const stages = team.stages ?? []; const idx = stages.findIndex(s => s.toLowerCase() === String(team.stage ?? "").toLowerCase());
  const p = team.progress; const pct = p && p.total ? Math.round(100*p.done/p.total) : 0;
  $("tile").innerHTML = '<div class="tile '+cls+'"><div class="name">LarpersUnited '+badge+'</div>'
    + '<div style="margin-top:4px"><b>'+esc(String(team.stage ?? "–").toUpperCase())+'</b> '+(idx>=0? (idx+1)+'/'+stages.length : '')+' · '+esc(team.status ?? "")+'</div>'
    + '<div class="bar"><i style="width:'+pct+'%"></i></div>'
    + '<div>'+esc(team.now ?? team.doneMessage ?? "")+'</div>'
    + '<div class="stages">'+stages.map(s=>'<span class="'+(s===team.stage?'on':'')+'">'+esc(s)+'</span>').join("")+'</div>'
    + '<div class="kv"><div>progress</div><div>'+(p? p.done+'/'+p.total : '–')+'</div>'
    + '<div>tests</div><div>'+(team.tests? team.tests.passed+' passed, '+team.tests.failed+' failed':'–')+'</div>'
    + '<div>agents active</div><div>'+(team.agents_active ?? '–')+'</div>'
    + '<div>human touches</div><div>'+(team.human_interventions ?? '–')+'</div>'
    + '<div>LLM calls</div><div>'+(team.usage?.llm_calls ?? '–')+'</div>'
    + '<div>tokens</div><div>'+tokens(team.usage).toLocaleString()+'</div>'
    + '<div>finished</div><div>'+(team.doneAt? hhmmss(team.doneAt):'–')+'</div>'
    + '<div>links</div><div>'+Object.entries(team.links ?? {}).map(([k,v])=>esc(k)+': '+esc(v)).join('<br>')+'</div></div></div>';
  $("s-count").textContent = team.count ?? 0;
  $("s-age").textContent = isFinite(age) ? Math.round(age)+" s" : "–";
  $("s-age").style.color = age > 180 ? "var(--red)" : age > 70 ? "var(--amber)" : "var(--green)";
  $("s-tokens").textContent = tokens(team.usage).toLocaleString();
  $("s-human").textContent = team.human_interventions ?? 0;
}
function row(html, detail, bad){
  const d = document.createElement("div"); d.className = "row" + (bad ? " bad" : "");
  d.innerHTML = html + '<pre>'+esc(JSON.stringify(detail, null, 2))+'</pre>';
  d.onclick = () => d.classList.toggle("open"); return d;
}
function addEvent(e){
  const b = e.body; const bad = e.problems.length || e.leaked.length;
  if (e.leaked.length) { leaks++; $("s-leaks").textContent = leaks; $("s-leaks").style.color = "var(--red)"; }
  const html = '<span class="t">'+hhmmss(e.at)+'</span><b>'+esc(b.type)+'</b> '+esc(b.stage ?? "")+' · '+esc(b.status ?? "")
    + (b.progress? ' · '+b.progress.done+'/'+b.progress.total : '') + '<br>'+esc(b.now ?? b.message ?? (b.stages? 'stages: '+b.stages.join(' → ') : ''))
    + (e.problems.length? '<br><span class="lvl-error">problems: '+esc(e.problems.join('; '))+'</span>':'')
    + (e.leaked.length? '<br><span class="lvl-error">LEAK: '+esc(e.leaked.join(', '))+'</span>':'');
  $("events").prepend(row(html, e, bad)); $("ev-count").textContent = $("events").children.length;
}
function addLog(l){
  nlogs++; $("s-logs").textContent = nlogs;
  if (l.leaked.length) { leaks++; $("s-leaks").textContent = leaks; $("s-leaks").style.color = "var(--red)"; }
  const x = l.line; const f = $("filter").value.toLowerCase();
  const html = '<span class="t">'+hhmmss(x.ts ?? l.at)+'</span><span class="kind">'+esc(x.kind)+'</span> <span class="lvl-'+esc(x.level)+'">'+esc(x.level ?? '')+'</span> '
    + esc([x.station, x.cardId, x.model].filter(Boolean).join(' · ')) + '<br>'+esc(String(x.msg ?? '').slice(0, 300))
    + (l.leaked.length? '<br><span class="lvl-error">LEAK: '+esc(l.leaked.join(', '))+'</span>':'');
  const r = row(html, x, l.leaked.length); r.dataset.text = JSON.stringify(x).toLowerCase();
  if (f && !r.dataset.text.includes(f)) r.style.display = "none";
  $("logs").prepend(r);
  while ($("logs").children.length > 1500) $("logs").lastChild.remove();
}
function addCheck(c){
  const k = c.check;
  const html = '<span class="t">'+hhmmss(c.at)+'</span><b style="color:'+(k.healthy?'var(--green)':'var(--amber)')+'">'+(k.healthy?'healthy':'STALE')+'</b>'
    + ' · last ok '+(k.ageSeconds ?? '?')+' s ago by '+esc(k.lastOkBy ?? '-')+' · reporter '+(k.reporterAlive?'alive':'<b class="lvl-error">dead</b>')
    + (k.actions?.length? '<br>did: '+esc(k.actions.join(', ')) : '');
  $("checks").prepend(row(html, k, !k.healthy)); $("wd-count").textContent = $("checks").children.length;
}
$("filter").oninput = () => { const f = $("filter").value.toLowerCase(); for (const r of $("logs").children) r.style.display = !f || r.dataset.text.includes(f) ? "" : "none"; };
const es = new EventSource("/stream");
es.addEventListener("init", (m) => { const s = JSON.parse(m.data); team = s.team; s.events.forEach(addEvent); s.logs.forEach(addLog); s.checks.forEach(addCheck); renderTile(); });
es.addEventListener("floor", (m) => { addEvent(JSON.parse(m.data)); });
es.addEventListener("team", (m) => { team = JSON.parse(m.data); renderTile(); });
es.addEventListener("log", (m) => addLog(JSON.parse(m.data)));
es.addEventListener("watchdog", (m) => addCheck(JSON.parse(m.data)));
setInterval(() => { $("clock").textContent = new Date().toLocaleTimeString("en-GB",{hour12:false}); renderTile(); }, 1000);
</script>
</body></html>`;
