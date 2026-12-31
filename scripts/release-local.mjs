// Builds, signs and verifies a desktop release on this machine; with --publish it also
// tags the release commit and creates the GitHub pre-release with `gh`. No CI involved.
//
//   node scripts/release-local.mjs            dry run: checks, package, sign, verify
//   node scripts/release-local.mjs --publish  the same, then tag, push the tag, publish
//
// The update signing key is read from KOALA_UPDATE_KEY_FILE
// (default .local/release-keys/update-private.pem) and never printed.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { releaseTagAction } from "./release-tag.mjs";

const root = process.cwd();
const publish = process.argv.includes("--publish");
const isWindows = process.platform === "win32";
const repo = "Shik3i/KoalaChat";
const keyFile = resolve(process.env.KOALA_UPDATE_KEY_FILE ?? ".local/release-keys/update-private.pem");

function run(command, args, options = {}) {
  console.log(`\n> ${[command, ...args].join(" ")}`);
  const result = spawnSync(command, args, {
    stdio: options.capture ? ["ignore", "pipe", "inherit"] : "inherit",
    // npm is a .cmd shim on Windows and needs a shell; its arguments here never contain spaces.
    encoding: "utf8", shell: isWindows && command === "npm", env: options.env ?? process.env,
  });
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed with exit code ${result.status}`);
  return (result.stdout ?? "").trim();
}
function runAsync(command, args, options = {}) {
  console.log(`\n> ${[command, ...args].join(" ")}`);
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      shell: isWindows && command === "npm",
      env: options.env ?? process.env,
    });
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`${command} ${args[0]} failed with exit code ${code ?? 1}`));
    });
  });
}
const git = (...args) => run("git", args, { capture: true });
const npm = "npm";

const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const tag = `v${version}`;
const notes = `docs/release-notes/${version}.md`;
const archive = ".local/release/KoalaChat-win32-x64.zip";
const manifest = ".local/release/latest-manifest.json";
const setup = ".local/release/KoalaChat-Setup-x64.exe";
const publicKey = "release/update-public.pem";

console.log(`KoalaChat ${version} (${publish ? "publish" : "dry run"})`);
if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Desktop releases are built on Windows x64");
if (!existsSync(notes)) throw new Error(`Missing release notes ${notes}`);
// The "What's new" dialog in src/changelog.ts only lists entries hardcoded there; releasing
// without adding the new version would show the previous release as the newest one.
const newestChangelogVersion = /export const changelogEntries[^=]*=\s*\[\s*\{\s*version:\s*"([^"]+)"/u.exec(readFileSync("src/changelog.ts", "utf8"))?.[1];
if (newestChangelogVersion !== version) {
  throw new Error(`src/changelog.ts newest entry is ${newestChangelogVersion ?? "missing"}; add ${version} to changelogEntries before releasing`);
}
if (!existsSync(keyFile)) throw new Error(`Missing update signing key ${keyFile} (set KOALA_UPDATE_KEY_FILE)`);
const requiredNode = readFileSync(".node-version", "utf8").trim();
if (process.versions.node !== requiredNode) throw new Error(`Use Node ${requiredNode} (found ${process.versions.node})`);
if (git("status", "--porcelain")) throw new Error("Commit or stash local changes first");
if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") throw new Error("Release from main");
// The commit everything below is checked and built from; the tag goes on exactly this one.
const releaseCommit = git("rev-parse", "HEAD");
let releaseTagActionForPublish = "create";
if (publish) {
  git("fetch", "--quiet", "origin", "main", "--tags");
  if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) throw new Error("Push main first; HEAD must equal origin/main");
  const localTag = git("tag", "--list", tag) ? git("rev-parse", `${tag}^{commit}`) : null;
  const remoteTag = git("ls-remote", "--tags", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`) || null;
  if (remoteTag && localTag === git("rev-parse", "HEAD")) {
    throw new Error(`Remote tag ${tag} already exists; verify the existing release instead of republishing`);
  }
  const head = git("rev-parse", "HEAD");
  const localTagIsAncestor = Boolean(localTag && localTag !== head && git("merge-base", localTag, head) === localTag);
  releaseTagActionForPublish = releaseTagAction({ head, localTag, localTagIsAncestor, remoteTag });
  if (releaseTagActionForPublish === "reuse") {
    console.log(`Reusing local tag ${tag} at HEAD.`);
  }
  run("gh", ["auth", "status"], { capture: true });
}

if (publish && process.env.KOALA_RELEASE_SKIP_LAB === "1") {
  throw new Error("KOALA_RELEASE_SKIP_LAB=1 is not allowed with --publish.");
}
if (process.env.KOALA_RELEASE_SKIP_LAB !== "1") {
  // Run dependency audit alongside `npm run verify` (typecheck, build, unit, unit-audio, lab and benchmark checks).
  const results = await Promise.allSettled([
    runAsync(npm, ["audit", "--audit-level=high"]),
    runAsync(npm, ["run", "verify"]),
  ]);
  const failures = results.filter((r) => r.status === "rejected").map((r) => r.reason);
  if (failures.length) {
    for (const failure of failures) console.error(failure instanceof Error ? failure.message : String(failure));
    throw failures[0];
  }
} else {
  run(npm, ["audit", "--audit-level=high"]);
  run(npm, ["run", "typecheck"]);
  run(npm, ["run", "build"]);
  run(npm, ["run", "test:lab", "--", "--project=unit", "--project=unit-audio", "--workers=4"]);
}
run(process.execPath, ["scripts/package-desktop.mjs", "--production"], {
  env: {
    ...process.env,
    KOALA_UPDATE_PRIVATE_KEY_PEM: readFileSync(keyFile, "utf8"),
    KOALA_UPDATE_URL: `https://github.com/${repo}/releases/download/${tag}/KoalaChat-win32-x64.zip`,
    KOALA_EXTENSION_PUBLIC_KEY_FILE: "release/extension-catalog-public.pem",
  },
});
run(process.execPath, ["scripts/verify-release.mjs", "--archive", archive, "--manifest", manifest, "--public-key", publicKey]);
run(process.execPath, ["scripts/verify-release.mjs", "--self-test"]);
copyFileSync(publicKey, ".local/release/koalachat-update-public.pem");

// The Apple Silicon Whisper program is built on a Mac (scripts/build-whisper-macos.sh); the catalog pins its hash.
const whisperMac = ".local/whisper-macos/whisper-cli-darwin-arm64.tar.gz";
const pinned = JSON.parse(readFileSync("extensions/catalog.json", "utf8")).macWhisper?.runtime?.sha256;
if (pinned) {
  if (!existsSync(whisperMac)) throw new Error(`Missing ${whisperMac}; run scripts/build-whisper-macos.sh on a Mac`);
  if (createHash("sha256").update(readFileSync(whisperMac)).digest("hex") !== pinned) throw new Error("The Whisper macOS archive does not match the catalog hash");
  copyFileSync(whisperMac, ".local/release/whisper-cli-darwin-arm64.tar.gz");
}

const assets = [...(pinned ? [".local/release/whisper-cli-darwin-arm64.tar.gz"] : []), setup, `${setup}.sha256`, archive, `${archive}.sha256`, manifest, ".local/release/koalachat-update-public.pem"];
if (!publish) {
  console.log(`\nDry run complete. Assets ready:\n  ${assets.join("\n  ")}\nRun again with --publish to tag ${tag} and publish the pre-release.`);
  process.exit(0);
}

// A commit or edit made while this ran would otherwise end up under the release tag.
if (git("rev-parse", "HEAD") !== releaseCommit || git("status", "--porcelain")) {
  throw new Error(`HEAD or the working tree changed during the release; nothing was tagged or published (built from ${releaseCommit})`);
}
const isStableRelease = Number(version.split(".")[0]) >= 1 && !version.includes("-");
const releaseTitle = isStableRelease ? `KoalaChat ${version}` : `KoalaChat ${version} Alpha`;
if (releaseTagActionForPublish === "reuse") {
  console.log(`Reusing verified local tag ${tag} at HEAD.`);
} else if (releaseTagActionForPublish === "move") {
  git("tag", "-d", tag);
  git("tag", "-a", tag, "-m", releaseTitle, releaseCommit);
} else {
  git("tag", "-a", tag, "-m", releaseTitle, releaseCommit);
}
// `releaseCommit` already passed full `npm run verify` above and was re-checked unchanged, so skip
// re-running the identical pre-push suite on the tag push itself.
run("git", ["push", "--no-verify", "origin", tag]);
run("gh", ["release", "create", tag, "--repo", repo, ...(isStableRelease ? [] : ["--prerelease"]), "--verify-tag",
  "--title", releaseTitle, "--notes-file", notes, ...assets]);
console.log(`\nPublished https://github.com/${repo}/releases/tag/${tag}`);
