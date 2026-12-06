// Compiles desktop/native/setup.cs with the C# compiler that ships with Windows. With a payload archive
// the result is the installer, without it the uninstaller.
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export function buildSetup({ output, icon, version, payload }) {
  const compiler = join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  if (!/^\d+\.\d+\.\d+$/u.test(version)) throw new Error("Installer version must be X.Y.Z");
  const info = output + ".info.cs";
  writeFileSync(info, [
    "using System.Reflection;",
    `[assembly: AssemblyTitle("KoalaChat ${payload ? "Setup" : "Uninstall"}")]`,
    '[assembly: AssemblyProduct("KoalaChat")]',
    '[assembly: AssemblyCompany("KoalaStuff")]',
    `[assembly: AssemblyVersion("${version}.0")]`,
    `[assembly: AssemblyInformationalVersion("${version}")]`,
  ].join("\n"));
  try {
    execFileSync(compiler, [
      "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/utf8output", "/codepage:65001",
      "/out:" + output, "/win32icon:" + icon,
      "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll",
      "/reference:System.IO.Compression.dll", "/reference:System.IO.Compression.FileSystem.dll",
      ...(payload ? ["/resource:" + payload + ",payload.zip"] : []),
      resolve("desktop/native/setup.cs"), info,
    ], { windowsHide: true, stdio: "inherit" });
  } finally {
    rmSync(info, { force: true });
  }
}
