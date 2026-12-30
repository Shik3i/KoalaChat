/**
 * Interface for KoalaChat's bundled renderer extensions.
 *
 * An extension is plain TypeScript that ships with the app (see `src/extensions/qr-code/` for the
 * documented example). It never runs third-party code: there is no loader for downloaded scripts,
 * because a guest runtime needs its own permission and sandbox review first (see the roadmap).
 *
 * What an extension can do is limited to the contribution points below and the narrow
 * {@link ExtensionContext}. It gets no connector, no keys, no network and no Node APIs; anything
 * leaving the device goes through the owner's explicit click (copy, save, open link, insert into draft).
 * Each extension can be switched on or off under Settings → Extensions.
 */
import type { ToastKind } from "./toast";

/** A message as an extension sees it: decrypted text, optional image, nothing else about the room. */
export type ExtensionMessage = {
  id: string;
  roomId: string;
  body: string;
  /** Present for image messages; `load()` returns the decrypted original bytes. */
  image?: { name: string; mime: string; load(): Promise<Uint8Array> };
};

export type PanelAction = {
  label: string;
  primary?: boolean;
  /** Return `false` to keep the panel open after the action. */
  run(): void | boolean | Promise<void | boolean>;
};

/** Everything an extension may ask the app to do. Each call is a direct result of the owner's action. */
export type ExtensionContext = {
  /** Short status line under the composer. */
  status(message: string, kind?: ToastKind): void;
  copyText(text: string): Promise<void>;
  /** Copies a PNG image to the clipboard (desktop); throws where unsupported. */
  copyImage(png: Uint8Array): Promise<void>;
  /** Clipboard image as PNG, or null. Desktop only. */
  readClipboardImage(): Promise<Uint8Array | null>;
  /** Saves a file through the platform's save dialog. */
  download(name: string, bytes: Uint8Array): Promise<void>;
  /** Puts text into the current chat's draft (appends to an existing draft). */
  insertDraft(text: string): void;
  /** Adds a file to the current chat's attachment queue, exactly like a normal paste. */
  attachFile(file: File): void;
  /** Opens an http(s) link in the system browser after the owner confirms the full address. */
  openLink(url: string): Promise<void>;
  /** Shows a themed panel with a title, any content and action buttons. */
  showPanel(options: { title: string; body: HTMLElement; actions?: PanelAction[] }): { close(): void };
  /** Aborted when the extension is disabled or the host is disposed. */
  signal?: AbortSignal;
  /** Registers cleanup invoked when the extension is disabled or disposed. */
  onDispose?(fn: () => void): void;
};

export type MessageAction = {
  id: string;
  label(): string;
  /** Cheap check; runs every time the context menu opens. */
  appliesTo(message: ExtensionMessage): boolean;
  run(message: ExtensionMessage, context: ExtensionContext): void | Promise<void>;
};

export type PasteHandler = {
  id: string;
  /** Cheap check on the file type before reading anything. */
  accepts(file: File): boolean;
  /**
   * "consumed" when the extension took over (the app does not attach the file); "pass" to let the app
   * attach it as usual. Must resolve quickly; long work belongs behind a panel.
   */
  handle(file: File, context: ExtensionContext): Promise<"consumed" | "pass">;
};

export type CommandContribution = {
  id: string;
  label(): string;
  hint?(): string;
  keywords?: string;
  run(context: ExtensionContext): void | Promise<void>;
};

export type ComposerAction = {
  id: string;
  label(): string;
  icon?: string;
  run(context: ExtensionContext): void | Promise<void>;
};

/** Limits an extension keeps, shown as rights chips in settings. Bundled code only, so declarative. */
export type ExtensionCapability = "no-network" | "no-send" | "no-keys";

export type KoalaExtension = {
  /** Stable id, also the settings key. Lowercase, digits and dashes. */
  id: string;
  /** Optional host API version (currently 1). */
  apiVersion?: 1;
  name(): string;
  description(): string;
  /** One line for the extension card; falls back to the description. */
  summary?(): string;
  capabilities?: readonly ExtensionCapability[];
  /** Link to the extension's documentation, shown in settings. */
  docsUrl?: string;
  enabledByDefault: boolean;
  messageActions?: readonly MessageAction[];
  pasteHandlers?: readonly PasteHandler[];
  commands?: readonly CommandContribution[];
  /** Optional buttons shown in the composer action menu when enabled. */
  composerActions?: readonly ComposerAction[];
  /** Optional lifecycle hooks triggered when the user toggles the extension. */
  onEnable?(context: ExtensionContext): void | Promise<void>;
  onDisable?(context: ExtensionContext): void | Promise<void>;
};

export class ExtensionHost {
  private readonly controllers = new Map<string, AbortController>();
  private readonly disposers = new Map<string, Array<() => void>>();

  constructor(
    private readonly extensions: readonly KoalaExtension[],
    private readonly enabledState: () => Readonly<Record<string, boolean>>,
    private readonly context: () => ExtensionContext,
  ) {
    const ids = new Set<string>();
    for (const extension of extensions) {
      if (!/^[a-z0-9-]{2,40}$/u.test(extension.id) || ids.has(extension.id)) throw new Error(`Invalid extension id: ${extension.id}`);
      if (extension.apiVersion !== undefined && extension.apiVersion !== 1) {
        throw new Error(`Unsupported extension apiVersion for ${extension.id}: ${String(extension.apiVersion)}`);
      }
      ids.add(extension.id);
    }
  }

  private scopedContext(id: string): ExtensionContext {
    let controller = this.controllers.get(id);
    if (!controller || controller.signal.aborted) {
      controller = new AbortController();
      this.controllers.set(id, controller);
    }
    const base = this.context();
    return {
      ...base,
      signal: controller.signal,
      onDispose: (fn: () => void) => {
        let list = this.disposers.get(id);
        if (!list) this.disposers.set(id, list = []);
        list.push(fn);
      },
    };
  }

  private runDisposers(id: string): void {
    this.controllers.get(id)?.abort();
    this.controllers.delete(id);
    const list = this.disposers.get(id);
    if (list) {
      this.disposers.delete(id);
      for (const fn of list.reverse()) {
        try { fn(); } catch {}
      }
    }
  }

  dispose(): void {
    for (const id of new Set([...this.controllers.keys(), ...this.disposers.keys()])) {
      this.runDisposers(id);
    }
  }

  all(): readonly KoalaExtension[] {
    return this.extensions;
  }

  isEnabled(id: string): boolean {
    const extension = this.extensions.find((entry) => entry.id === id);
    if (!extension) return false;
    return this.enabledState()[id] ?? extension.enabledByDefault;
  }

  private active(): KoalaExtension[] {
    return this.extensions.filter((extension) => this.isEnabled(extension.id));
  }

  /** Context menu entries for a message. Failures are reported in the status line, never thrown. */
  messageActions(message: ExtensionMessage): Array<{ label: string; run(): void }> {
    return this.active().flatMap((extension) => (extension.messageActions ?? [])
      .filter((action) => {
        try { return action.appliesTo(message); } catch { return false; }
      })
      .map((action) => ({ label: action.label(), run: () => void this.guard(() => action.run(message, this.scopedContext(extension.id))) })));
  }

  commands(): Array<{ id: string; label: string; hint?: string; keywords?: string; run(): void }> {
    return this.active().flatMap((extension) => (extension.commands ?? []).map((command) => ({
      id: `ext:${extension.id}:${command.id}`,
      label: command.label(),
      hint: command.hint?.(),
      keywords: command.keywords,
      run: () => void this.guard(() => command.run(this.scopedContext(extension.id))),
    })));
  }

  composerActions(): Array<{ id: string; label: string; icon?: string; run(): void }> {
    return this.active().flatMap((extension) => (extension.composerActions ?? []).map((action) => ({
      id: `ext:${extension.id}:${action.id}`,
      label: action.label(),
      icon: action.icon,
      run: () => void this.guard(() => action.run(this.scopedContext(extension.id))),
    })));
  }

  notifyToggle(id: string, enabled: boolean): void {
    const extension = this.extensions.find((entry) => entry.id === id);
    if (!extension) return;
    if (!enabled) {
      this.runDisposers(id);
      if (extension.onDisable) {
        const aborted = new AbortController();
        aborted.abort();
        const ctx: ExtensionContext = {
          ...this.context(),
          signal: aborted.signal,
          onDispose: () => {},
        };
        void this.guard(() => extension.onDisable!(ctx));
      }
      return;
    }
    if (extension.onEnable) void this.guard(() => extension.onEnable!(this.scopedContext(id)));
  }

  /** Offers pasted files to enabled extensions; returns the files the app should still attach. */
  async handlePaste(files: readonly File[]): Promise<File[]> {
    const remaining: File[] = [];
    for (const file of files) {
      let consumed = false;
      for (const extension of this.active()) {
        for (const handler of extension.pasteHandlers ?? []) {
          if (consumed) continue;
          let accepts = false;
          try { accepts = handler.accepts(file); } catch { continue; }
          if (!accepts) continue;
          try {
            consumed = await handler.handle(file, this.scopedContext(extension.id)) === "consumed";
          } catch (error) {
            this.context().status(error instanceof Error ? error.message : String(error), "error");
          }
        }
      }
      if (!consumed) remaining.push(file);
    }
    return remaining;
  }

  private async guard(run: () => void | Promise<void>) {
    try {
      await run();
    } catch (error) {
      this.context().status(error instanceof Error ? error.message : String(error), "error");
    }
  }
}
