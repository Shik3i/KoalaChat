import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import { basename, dirname } from "node:path";

/**
 * Resolves the `.app` bundle path when running inside a packaged macOS app
 * (`<dir>/KoalaChat.app/Contents/MacOS/KoalaChat`), or returns undefined.
 */
export function macAppBundlePath(execPath: string, platform = process.platform): string | undefined {
  if (platform !== "darwin") return undefined;
  const macOsDir = dirname(execPath);
  const contentsDir = dirname(macOsDir);
  const bundleDir = dirname(contentsDir);
  if (basename(macOsDir) !== "MacOS" || basename(contentsDir) !== "Contents" || !bundleDir.endsWith(".app")) {
    return undefined;
  }
  return bundleDir;
}

/**
 * Checks whether the `.app` bundle can be replaced in-place by the current user
 * (not translocated by Gatekeeper and both bundle + parent directory are writable).
 */
export function canInstallMacUpdate(execPath: string, platform = process.platform): boolean {
  const bundle = macAppBundlePath(execPath, platform);
  if (!bundle || bundle.includes("/AppTranslocation/")) return false;
  if (!existsSync("/usr/bin/ditto")) return false;
  try {
    accessSync(bundle, constants.W_OK);
    accessSync(dirname(bundle), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

const macUpdateScript = `
set -eu
OLD_PID="$1"
ARCHIVE="$2"
TARGET_APP="$3"
WORK_DIR="$4"

# Wait for the running Electron process to exit before swapping the bundle.
i=0
while kill -0 "$OLD_PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 150 ]; then
    exit 1
  fi
  /bin/sleep 0.2
done

STAGE=$(/usr/bin/mktemp -d "$WORK_DIR/stage.XXXXXX")
BACKUP="$WORK_DIR/KoalaChat.app.backup"
cleanup() {
  /bin/rm -rf "$STAGE"
}
trap cleanup EXIT

/usr/bin/ditto -xk "$ARCHIVE" "$STAGE"
NEW_APP="$STAGE/$(/usr/bin/basename "$TARGET_APP")"
if [ ! -d "$NEW_APP" ]; then
  NEW_APP="$STAGE/KoalaChat.app"
fi
if [ ! -x "$NEW_APP/Contents/MacOS/KoalaChat" ]; then
  exit 1
fi

/usr/bin/xattr -dr com.apple.quarantine "$NEW_APP" 2>/dev/null || true
/bin/rm -rf "$BACKUP"
if [ -e "$TARGET_APP" ]; then
  /bin/mv "$TARGET_APP" "$BACKUP"
fi
if ! /bin/mv "$NEW_APP" "$TARGET_APP"; then
  if [ -e "$BACKUP" ]; then
    /bin/mv "$BACKUP" "$TARGET_APP" || true
  fi
  exit 1
fi

/bin/rm -rf "$BACKUP" "$ARCHIVE"
/usr/bin/open -a "$TARGET_APP"
`;

/** Spawns a detached POSIX helper that waits for the app to quit, swaps the `.app` bundle and relaunches it. */
export function spawnMacUpdateHelper({ pid, archive, bundlePath, updatesDirectory }: {
  pid: number;
  archive: string;
  bundlePath: string;
  updatesDirectory: string;
}) {
  mkdirSync(updatesDirectory, { recursive: true });
  spawn("/bin/sh", ["-c", macUpdateScript, "koala-mac-update", String(pid), archive, bundlePath, updatesDirectory], {
    cwd: updatesDirectory,
    detached: true,
    stdio: "ignore",
  }).unref();
}
