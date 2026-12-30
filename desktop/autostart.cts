// Start at login. The operating system owns the state: the user can switch the entry off in the Task
// Manager, macOS settings or Linux autostart directory, so the app reads it there and writes only
// when the user changes it.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Marks a start by the operating system (Windows/Linux); a click on the icon has no such argument. */
export const autostartArgument = "--autostart";
const windowsHelperName = "Uninstall-KoalaChat.exe";
const linuxDesktopName = "koalachat.desktop";

/** Only managed per-user Windows installs should touch HKCU Run; portable folders stay self-contained. */
export function isManagedWindowsInstall(
  execPath: string,
  localAppData: string | undefined,
  exists: (file: string) => boolean = existsSync,
): boolean {
  if (!localAppData) return false;
  const installation = dirname(execPath);
  return installation.toLowerCase() === join(localAppData, "Programs", "KoalaChat").toLowerCase() &&
    exists(join(installation, windowsHelperName));
}

type LoginItem = { name: string; path: string; args: string[]; enabled: boolean };
type LoginItemSettings = { openAtLogin: boolean; executableWillLaunchAtLogin?: boolean; wasOpenedAtLogin?: boolean; launchItems?: LoginItem[] };
export type LoginItemApi = {
  getLoginItemSettings(options?: { args?: string[] }): LoginItemSettings;
  setLoginItemSettings(settings: { openAtLogin: boolean; args?: string[]; enabled?: boolean }): void;
};

export type LinuxAutostartEnv = {
  execPath: string;
  configHome: string;
  exists?: (file: string) => boolean;
  read?: (file: string) => string;
  write?: (file: string, content: string) => void;
  mkdir?: (dir: string) => void;
  remove?: (file: string) => void;
};

function quoteDesktopExec(execPath: string): string {
  const escaped = execPath.replace(/(["\\$`])/gu, "\\$1").replace(/%/gu, "%%");
  return `"${escaped}" ${autostartArgument}`;
}

export class Autostart {
  private readonly linux: LinuxAutostartEnv;

  constructor(
    private readonly api: LoginItemApi,
    private readonly platform: NodeJS.Platform,
    private readonly argv: readonly string[],
    linux?: Partial<LinuxAutostartEnv>,
  ) {
    this.linux = {
      execPath: linux?.execPath ?? (process.platform === "linux" && process.env.APPIMAGE ? process.env.APPIMAGE : process.execPath),
      configHome: linux?.configHome ?? (process.env.XDG_CONFIG_HOME || join(homedir(), ".config")),
      exists: linux?.exists ?? existsSync,
      read: linux?.read ?? ((file) => readFileSync(file, "utf8")),
      write: linux?.write ?? ((file, content) => {
        const tmp = `${file}.${process.pid}.tmp`;
        try {
          writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600, flush: true });
          renameSync(tmp, file);
        } catch (err) {
          rmSync(tmp, { force: true });
          throw err;
        }
      }),
      mkdir: linux?.mkdir ?? ((dir) => mkdirSync(dir, { recursive: true, mode: 0o700 })),
      remove: linux?.remove ?? ((file) => rmSync(file, { force: true })),
    };
  }

  get supported(): boolean {
    return this.platform === "win32" || this.platform === "darwin" || this.platform === "linux";
  }

  private linuxDesktopFile(): string {
    return join(this.linux.configHome, "autostart", linuxDesktopName);
  }

  /** Whether the app really starts at the next login. */
  enabled(): boolean {
    if (!this.supported) return false;
    if (this.platform === "darwin") return this.api.getLoginItemSettings().openAtLogin;
    if (this.platform === "linux") {
      const file = this.linuxDesktopFile();
      if (!this.linux.exists!(file)) return false;
      try {
        const text = this.linux.read!(file);
        return !/^\s*Hidden\s*=\s*true\s*$/imu.test(text) && !/^\s*X-GNOME-Autostart-enabled\s*=\s*false\s*$/imu.test(text);
      } catch {
        return false;
      }
    }
    const own = this.api.getLoginItemSettings({ args: [autostartArgument] });
    if (own.openAtLogin) return own.executableWillLaunchAtLogin !== false;
    const old = this.api.getLoginItemSettings();
    return old.openAtLogin && old.executableWillLaunchAtLogin !== false;
  }

  set(openAtLogin: boolean): void {
    if (!this.supported || this.enabled() === openAtLogin) return;
    if (this.platform === "linux") {
      const file = this.linuxDesktopFile();
      if (!openAtLogin) {
        this.linux.remove!(file);
        return;
      }
      this.linux.mkdir!(dirname(file));
      const content = [
        "[Desktop Entry]",
        "Type=Application",
        "Version=1.0",
        "Name=KoalaChat",
        "Comment=Encrypted Matrix Messenger",
        `Exec=${quoteDesktopExec(this.linux.execPath)}`,
        "Terminal=false",
        "X-GNOME-Autostart-enabled=true",
        "",
      ].join("\n");
      this.linux.write!(file, content);
      return;
    }
    if (this.platform === "win32" && !openAtLogin) {
      const own = this.api.getLoginItemSettings({ args: [autostartArgument] });
      const old = this.api.getLoginItemSettings();
      if (own.openAtLogin) this.write(false, true);
      else if (old.openAtLogin) this.api.setLoginItemSettings({ openAtLogin: false });
      return;
    }
    this.write(openAtLogin, true);
  }

  /** Entries from before 0.7.1 carry no argument; they get it without switching anything on. */
  migrate(): void {
    if (this.platform !== "win32" || this.api.getLoginItemSettings({ args: [autostartArgument] }).openAtLogin) return;
    const old = this.api.getLoginItemSettings();
    if (old.openAtLogin) this.write(true, old.executableWillLaunchAtLogin !== false);
  }

  /** True when the operating system started the app at login, not the user. */
  startedAtLogin(): boolean {
    if (this.platform === "darwin") {
      // wasOpenedAtLogin is primary; --autostart is kept as fallback for custom LaunchAgent starts.
      return this.api.getLoginItemSettings().wasOpenedAtLogin === true || this.argv.includes(autostartArgument);
    }
    return this.argv.includes(autostartArgument);
  }

  private write(openAtLogin: boolean, enabled: boolean): void {
    this.api.setLoginItemSettings(this.platform === "win32" ? { openAtLogin, enabled, args: [autostartArgument] } : { openAtLogin });
  }
}
