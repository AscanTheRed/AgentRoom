// Starts the built server, binding to 127.0.0.1 by default unless HOST or
// NITRO_HOST is set, and rewrites the printed address from localhost to
// 127.0.0.1 so the link in the terminal can be opened in the browser.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = join(root, ".output", "server", "index.mjs");

const env = { ...process.env };
const explicitHost = env.NITRO_HOST?.trim() || env.HOST?.trim();
if (!explicitHost) {
  env.HOST = "127.0.0.1";
  env.NITRO_HOST = "127.0.0.1";
} else {
  if (!env.HOST) env.HOST = explicitHost;
  if (!env.NITRO_HOST) env.NITRO_HOST = explicitHost;
}

const child = spawn(process.execPath, [server], {
  cwd: root,
  env,
  stdio: ["inherit", "pipe", "pipe"],
});

function rewrite(chunk) {
  return chunk.toString("utf8").replaceAll("http://localhost:", "http://127.0.0.1:");
}

child.stdout.on("data", (chunk) => process.stdout.write(rewrite(chunk)));
child.stderr.on("data", (chunk) => process.stderr.write(rewrite(chunk)));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
