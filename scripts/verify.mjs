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

async function ensureDefaultAccounts() {
  const { ensureLabAccounts } = await import("../test/lab-accounts.ts");
  await ensureLabAccounts(["alice", "bob", "charlie"]);
}

const totalStarted = Date.now();
const unitWorkers = String(Math.max(2, Math.min(6, Math.floor(cpus().length / 2) || 2)));

try {
  await run("docker", ["compose", "config", "--quiet"], "docker compose config");

  // Wave 1: bring up Synapse + default accounts in parallel with typecheck + build.
  const dockerReady = (async () => {
    await run("docker", ["compose", "up", "-d", "--wait", "synapse"], "docker compose up synapse");
    await ensureDefaultAccounts();
    console.log("[verify] default lab accounts ready (HTTP)");
  })();
  const built = (async () => {
    await run(process.execPath, [process.env.npm_execpath, "run", "typecheck"], "typecheck");
    await run(process.execPath, [process.env.npm_execpath, "run", "build"], "build");
  })();
  await Promise.all([dockerReady, built]);

  // Wave 2: pure Node unit specs run across CPU cores; non-clipboard lab specs run at workers=2; clipboard specs stay serial.
  await run(process.execPath, [process.env.npm_execpath, "run", "test:lab", "--", "--project=unit", `--workers=${unitWorkers}`], `playwright unit (workers=${unitWorkers})`);
  await run(process.execPath, [process.env.npm_execpath, "run", "test:lab", "--", "--project=lab-parallel", "--workers=2"], "playwright lab-parallel (workers=2)");
  await run(process.execPath, [process.env.npm_execpath, "run", "test:lab", "--", "--project=lab-serial", "--workers=1"], "playwright lab-serial (workers=1)");

  // Wave 3: timeline performance budget check (P-02).
  await run(process.execPath, ["scripts/benchmark-timeline.mjs", "--check"], "benchmark-timeline --check");

  console.log(`[verify] total finished in ${((Date.now() - totalStarted) / 1000).toFixed(1)}s`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
