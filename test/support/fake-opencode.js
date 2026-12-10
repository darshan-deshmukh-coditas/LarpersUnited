// A stand-in for the `opencode` binary. Usage: node fake-opencode.js run --model M --agent A  (prompt on stdin)
//
// Default mode (M02): the prompt picks the behaviour: "hang" never exits; "fail" exits 3; anything
// else prints a transcript and writes touched.txt.
//
// Scripted mode (M03): set FAKE_OPENCODE_SCRIPT to a JSON file
//   { "steps": [ { "edits": { "<path>": "<content>" | null }, "reply": "<text>", "exit": 0, "hang": false } ] }
// Each run uses the next step (the last one repeats): it applies the edits in the cwd (null deletes),
// prints the reply, and exits with `exit`. Every prompt is appended to <script>.prompts.jsonl.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (prompt += chunk));
process.stdin.on("end", () => {
  const flag = (name) => args[args.indexOf(name) + 1];
  const script = process.env.FAKE_OPENCODE_SCRIPT;
  if (script) {
    scripted(script, flag);
    return;
  }
  if (prompt.includes("hang")) {
    setInterval(() => undefined, 1000);
    return;
  }
  console.log(`cwd=${process.cwd()}`);
  console.log(`model=${flag("--model")} agent=${flag("--agent")} args=${args.join(" ")}`);
  console.log("| Read  src/a.ts");
  console.log("| Edit  src/a.ts");
  console.log("| Bash  npm test");
  console.log(JSON.stringify({ type: "tool_use", name: "write" }));
  console.log(JSON.stringify({ type: "step", tokens: { input: 120, output: 30 } }));
  writeFileSync("touched.txt", "by fake opencode");
  process.exit(prompt.includes("fail") ? 3 : 0);
});

function scripted(script, flag) {
  const { steps } = JSON.parse(readFileSync(script, "utf8"));
  const counter = `${script}.count`;
  const n = existsSync(counter) ? Number(readFileSync(counter, "utf8")) : 0;
  writeFileSync(counter, String(n + 1));
  appendFileSync(`${script}.prompts.jsonl`, `${JSON.stringify({ n, model: flag("--model"), prompt })}\n`);
  const step = steps[Math.min(n, steps.length - 1)] ?? {};

  if (step.hang) {
    setInterval(() => undefined, 1000);
    return;
  }
  for (const [file, content] of Object.entries(step.edits ?? {})) {
    const full = path.join(process.cwd(), ...file.split("/"));
    if (content === null) {
      rmSync(full, { force: true });
    } else {
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
    console.log(`| Edit  ${file}`);
  }
  console.log(JSON.stringify({ type: "step", tokens: { input: 1000, output: 200 } }));
  if (step.reply) console.log(step.reply);
  process.exit(step.exit ?? 0);
}
