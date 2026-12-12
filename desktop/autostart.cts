// Start at login. The operating system owns the state: the user can switch the entry off in the Task
// Manager or in the macOS settings, so the app reads it there and writes only when the user changes it.

/** Marks a start by the operating system (Windows); a click on the icon has no such argument. */
export const autostartArgument = "--autostart";

type LoginItem = { name: string; path: string; args: string[]; enabled: boolean };
type LoginItemSettings = { openAtLogin: boolean; executableWillLaunchAtLogin?: boolean; wasOpenedAtLogin?: boolean; launchItems?: LoginItem[] };
export type LoginItemApi = {
  getLoginItemSettings(options?: { args?: string[] }): LoginItemSettings;
  setLoginItemSettings(settings: { openAtLogin: boolean; args?: string[]; enabled?: boolean }): void;
};

export class Autostart {
  constructor(private readonly api: LoginItemApi, private readonly platform: NodeJS.Platform, private readonly argv: readonly string[]) {}

  get supported(): boolean {
    return this.platform === "win32" || this.platform === "darwin";
  }

  /** Whether the app really starts at the next login. */
  enabled(): boolean {
    if (!this.supported) return false;
    if (this.platform === "darwin") return this.api.getLoginItemSettings().openAtLogin;
    const own = this.api.getLoginItemSettings({ args: [autostartArgument] });
    return (own.openAtLogin || this.api.getLoginItemSettings().openAtLogin) && own.executableWillLaunchAtLogin !== false;
  }

  set(openAtLogin: boolean): void {
    if (!this.supported || this.enabled() === openAtLogin) return;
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
    return this.platform === "darwin" ? this.api.getLoginItemSettings().wasOpenedAtLogin === true
      : this.argv.includes(autostartArgument);
  }

  private write(openAtLogin: boolean, enabled: boolean): void {
    this.api.setLoginItemSettings(this.platform === "win32" ? { openAtLogin, enabled, args: [autostartArgument] } : { openAtLogin });
  }
}
