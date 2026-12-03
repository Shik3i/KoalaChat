import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform === "win32" && process.arch === "x64") {
  const compiler = join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const source = fileURLToPath(new URL("../desktop/native/whisper-sandbox.cs", import.meta.url));
  const output = fileURLToPath(new URL("../dist-main/", import.meta.url));
  mkdirSync(output, { recursive: true });
  execFileSync(compiler, ["/nologo", "/target:exe", "/platform:x64", "/optimize+", "/out:" + join(output, "whisper-sandbox.exe"), source],
    { windowsHide: true, stdio: "inherit" });
}
