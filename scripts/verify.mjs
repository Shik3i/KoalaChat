import { spawnSync } from "node:child_process";

const checks = [
  ["docker", "compose", "config", "--quiet"],
  ["docker", "compose", "up", "-d", "--wait", "synapse"],
  ["docker", "compose", "run", "--rm", "accounts"],
  [process.execPath, process.env.npm_execpath, "run", "typecheck"],
  [process.execPath, process.env.npm_execpath, "run", "build"],
  [process.execPath, process.env.npm_execpath, "run", "test:lab"],
];

for (const [command, ...args] of checks) {
  const { status, error } = spawnSync(command, args, { stdio: "inherit" });
  if (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (status !== 0) process.exit(status ?? 1);
}
