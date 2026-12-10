// A stand-in for the `opencode` binary. Usage: node fake-opencode.js run --model M --agent A  (prompt on stdin)
// The prompt picks the behaviour: "hang" never exits; "fail" exits 3; anything else prints a transcript.
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (prompt += chunk));
process.stdin.on("end", () => {
  const flag = (name) => args[args.indexOf(name) + 1];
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
