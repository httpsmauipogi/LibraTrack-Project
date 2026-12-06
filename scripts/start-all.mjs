import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apps = [
  { name: "libratrack", port: 3000, color: "\x1b[36m" },
  { name: "catalog", port: 3001, color: "\x1b[35m" },
  { name: "betlog", port: 3002, color: "\x1b[33m" }
];

const reset = "\x1b[0m";
const children = [];

for (const app of apps) {
  const child = spawn(process.execPath, ["index.js"], {
    cwd: path.join(root, app.name),
    env: { ...process.env, PORT: String(app.port) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  children.push(child);

  const prefix = `${app.color}[${app.name}]${reset}`;
  const forward = (stream, out) => {
    let buf = "";
    stream.on("data", (chunk) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) out.write(`${prefix} ${line}\n`);
      }
    });
    stream.on("end", () => {
      if (buf.trim()) out.write(`${prefix} ${buf}\n`);
    });
  };

  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);

  child.on("exit", (code, signal) => {
    console.log(`${prefix} exited (${signal || code})`);
  });
}

const shutdown = (signal) => {
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

console.log("Starting LibraTrack system...");
console.log("  Member portal:  http://localhost:3000");
console.log("  Catalog admin:  http://localhost:3001");
console.log("  Borrow portal:  http://localhost:3002");
console.log("Press Ctrl+C to stop all.");
