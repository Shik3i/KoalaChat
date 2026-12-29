import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";

const expectedNode = readFileSync(new URL("../.node-version", import.meta.url), "utf8").trim();
if (process.versions.node !== expectedNode) {
  console.error(`KoalaChat requires Node.js ${expectedNode} for verify. Found ${process.versions.node}.`);
  process.exit(1);
}

function run(command, args, label) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(command, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) => {
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      if (code === 0) {
        console.log(`[verify] ${label} finished in ${secs}s`);
        resolve();
      } else {
        reject(new Error(`${label} failed with exit code ${code ?? 1} after ${secs}s`));
      }
    });
  });
}

/** Runs all tasks at once and waits for every one, so one failure neither hides nor orphans the others. */
async function runAll(tasks) {
  const results = await Promise.allSettled(tasks.map((task) => task()));
  const failures = results.filter((result) => result.status === "rejected").map((result) => result.reason);
  if (failures.length) {
    for (const failure of failures) console.error(failure instanceof Error ? failure.message : String(failure));
    throw failures[0];
  }
}

async function ensureDefaultAccounts() {
  const { ensureLabAccounts } = await import("../test/lab-accounts.ts");
  await ensureLabAccounts(["alice", "bob", "charlie"]);
}

const totalStarted = Date.now();
const cores = cpus().length || 2;
const unitWorkers = String(Math.max(2, Math.min(6, Math.floor(cores / 2) || 2)));
const labParallelWorkers = String(Math.max(2, Math.min(4, Math.floor(cores / 2) || 2)));

try {
  await run("docker", ["compose", "config", "--quiet"], "docker compose config");

  // Wave 1: Synapse + default accounts in parallel with typecheck + build.
  await runAll([
    async () => {
      await run("docker", ["compose", "up", "-d", "--wait", "synapse"], "docker compose up synapse");
      await ensureDefaultAccounts();
      console.log("[verify] default lab accounts ready (HTTP)");
    },
    async () => {
      await run(process.execPath, [process.env.npm_execpath, "run", "typecheck"], "typecheck");
      await run(process.execPath, [process.env.npm_execpath, "run", "build"], "build");
    },
  ]);

  // Wave 2: pure Node unit specs run across CPU cores, then the real-time audio spec on its own.
  await run(process.execPath, [process.env.npm_execpath, "run", "test:lab", "--", "--project=unit", `--workers=${unitWorkers}`], `playwright unit (workers=${unitWorkers})`);
  await run(process.execPath, [process.env.npm_execpath, "run", "test:lab", "--", "--project=unit-audio", "--workers=1"], "playwright unit-audio (workers=1)");

  // Wave 3: both Electron/Synapse batches at once. The parallel batch uses isolated temp
  // profiles and no OS clipboard; the clipboard batch keeps its single worker. Separate output
  // dirs keep the two Playwright processes from clearing each other's artifacts.
  await runAll([
    () => run(process.execPath, [process.env.npm_execpath, "run", "test:lab", "--", "--project=lab-parallel", `--workers=${labParallelWorkers}`, "--output=test-results/lab-parallel"], `playwright lab-parallel (workers=${labParallelWorkers})`),
    () => run(process.execPath, [process.env.npm_execpath, "run", "test:lab", "--", "--project=lab-serial", "--workers=1", "--output=test-results/lab-serial"], "playwright lab-serial (workers=1)"),
  ]);

  // Wave 4: timeline performance budget check (P-02) runs alone — it measures frame timing.
  await run(process.execPath, ["scripts/benchmark-timeline.mjs", "--check"], "benchmark-timeline --check");

  console.log(`[verify] total finished in ${((Date.now() - totalStarted) / 1000).toFixed(1)}s`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
