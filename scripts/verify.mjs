import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const expectedNode = readFileSync(new URL("../.node-version", import.meta.url), "utf8").trim();
if (process.versions.node !== expectedNode) {
  console.error(`KoalaChat requires Node.js ${expectedNode} for verify. Found ${process.versions.node}.`);
  process.exit(1);
}

const checks = [
  ["docker", "compose", "config", "--quiet"],
  ["docker", "compose", "up", "-d", "--wait", "synapse"],
  ["docker", "compose", "run", "--rm", "accounts"],
  [process.execPath, process.env.npm_execpath, "run", "typecheck"],
  [process.execPath, process.env.npm_execpath, "run", "build"],
  [process.execPath, process.env.npm_execpath, "run", "test:lab"],
  // Budgets: room switch in a 5,000-message room and the offline start from stored history (P-02).
  [process.execPath, "scripts/benchmark-timeline.mjs", "--check"],
];

for (const [command, ...args] of checks) {
  const { status, error } = spawnSync(command, args, { stdio: "inherit" });
  if (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (status !== 0) process.exit(status ?? 1);
}
