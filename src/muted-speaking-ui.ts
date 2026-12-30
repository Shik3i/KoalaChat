/**
 * UI & raw-mic runtime wiring for TeamSpeak-style "speaking while muted" warnings (#101).
 * Uses the shared ref-counted `RawMicCapture` (same raw stream used by Whisper #99),
 * mounts a compact banner above `#call-controls` with "Unmute" + "Pause ▾" menu,
 * adds right-click pause menu on `#call-toggle-mic`, and plays `callMutedSpeaking` via call output.
 */
import { MutedSpeakingDetector, type MutedSpeakingSnooze, type MutedSpeakingState } from "./muted-speaking";
import { t } from "./i18n";
import type { RawMicCapture } from "./raw-mic-capture";

export type MutedSpeakingUiDeps = {
  rawMic: RawMicCapture;
  getState: () => MutedSpeakingState & { deviceId?: string };
  onUnmute: () => void;
  onPlayTone: () => void;
  onDisableForever: () => void;
  onToggleSound: (enabled: boolean) => void;
  onNotifyHidden: () => void;
  onChange: (active: boolean) => void;
  isWindowHidden: () => boolean;
};

const FRAME_INTERVAL_MS = 40;

export class MutedSpeakingController {
  private readonly detector = new MutedSpeakingDetector();
  private audioCtx?: AudioContext;
  private analyser?: AnalyserNode;
  private source?: MediaStreamAudioSourceNode;
  private sampleBuf?: Float32Array<ArrayBuffer>;
  private pollTimer?: ReturnType<typeof setInterval>;
  private durationTimer?: ReturnType<typeof setInterval>;
  private banner?: HTMLElement;
  private durationEl?: HTMLElement;
  private menu?: HTMLElement;
  private menuAbort?: AbortController;
  private menuAnchor?: HTMLElement;
  private unsubMic?: () => void;
  private attachedStream?: MediaStream;
  private micOwned = false;
  private active = false;
  private toastedThisBurst = false;

  constructor(private readonly deps: MutedSpeakingUiDeps) {
    this.unsubMic = deps.rawMic.onChange((stream) => this.attachStream(stream));
    this.bindMicContextMenu();
  }

  get isActive(): boolean {
    return this.active;
  }

  get snooze(): MutedSpeakingSnooze {
    return this.detector.currentSnooze;
  }

  sync(): void {
    const state = this.deps.getState();
    const ev = this.detector.syncState(state);
    if (ev?.type === "stop") this.setActive(false);

    const shouldListen = state.inCall && (state.muted || state.deafened) && !state.ptt && state.notifyEnabled && this.detector.currentSnooze === "none";
    if (shouldListen && !this.micOwned) {
      this.micOwned = true;
      void this.deps.rawMic.acquire("muted-speaking", state.deviceId).then((stream) => {
        if (this.micOwned) this.attachStream(stream);
      });
    } else if (!shouldListen && this.micOwned) {
      this.micOwned = false;
      this.detachAudio();
      this.deps.rawMic.release("muted-speaking");
    }
  }

  private attachStream(stream: MediaStream | undefined): void {
    if (stream && this.attachedStream === stream && this.audioCtx) return;
    this.detachAudio();
    if (!stream || !this.micOwned || typeof AudioContext === "undefined") return;
    this.attachedStream = stream;
    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      this.audioCtx = ctx;
      this.source = source;
      this.analyser = analyser;
      this.sampleBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.pollTimer = setInterval(() => this.tick(), FRAME_INTERVAL_MS);
    } catch {
      this.detachAudio();
    }
  }

  private detachAudio(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = undefined;
    try { this.source?.disconnect(); } catch {}
    try { this.analyser?.disconnect(); } catch {}
    if (this.audioCtx) void this.audioCtx.close().catch(() => {});
    this.source = undefined;
    this.analyser = undefined;
    this.audioCtx = undefined;
    this.sampleBuf = undefined;
  }

  private tick(): void {
    if (!this.analyser || !this.sampleBuf) return;
    this.analyser.getFloatTimeDomainData(this.sampleBuf);
    let sumSq = 0;
    for (let i = 0; i < this.sampleBuf.length; i++) sumSq += this.sampleBuf[i] * this.sampleBuf[i];
    const rms = Math.sqrt(sumSq / this.sampleBuf.length);
    const state = this.deps.getState();
    const ev = this.detector.pushRms(rms, state, Date.now());
    if (ev?.type === "speak") {
      this.setActive(true);
      if (ev.playTone) this.deps.onPlayTone();
      if (!this.toastedThisBurst && this.deps.isWindowHidden()) {
        this.toastedThisBurst = true;
        this.deps.onNotifyHidden();
      }
    } else if (ev?.type === "stop") {
      this.setActive(false);
    }
  }

  private setActive(next: boolean): void {
    if (this.active === next) return;
    this.active = next;
    if (!next) this.toastedThisBurst = false;
    const micBtn = document.getElementById("call-toggle-mic");
    if (micBtn) {
      micBtn.classList.toggle("muted-speaking-warn", next);
      if (next) micBtn.setAttribute("aria-label", t("auditUi.mutedSpeakingNotify"));
    }
    this.updateBanner();
    this.deps.onChange(next);
  }

  private ensureBanner(): HTMLElement | undefined {
    if (this.banner?.isConnected) return this.banner;
    const controls = document.getElementById("call-controls") ?? document.querySelector<HTMLElement>(".call-controls");
    if (!controls?.parentElement) return undefined;
    const bar = document.createElement("div");
    bar.id = "muted-speaking-banner";
    bar.className = "muted-speaking-banner";
    bar.setAttribute("role", "status");
    bar.setAttribute("aria-live", "polite");
    bar.hidden = true;

    const text = document.createElement("span");
    text.className = "muted-speaking-text";
    text.textContent = t("auditUi.mutedSpeakingBanner");
    const dur = document.createElement("span");
    dur.className = "muted-speaking-dur";
    dur.setAttribute("aria-live", "off");
    dur.textContent = "0:00";
    this.durationEl = dur;

    const unmuteBtn = document.createElement("button");
    unmuteBtn.type = "button";
    unmuteBtn.className = "primary";
    unmuteBtn.textContent = t("auditUi.mutedSpeakingUnmute");
    unmuteBtn.onclick = () => {
      this.deps.onUnmute();
      this.sync();
    };

    const pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.textContent = t("auditUi.mutedSpeakingPauseMenu");
    pauseBtn.onclick = (e) => {
      e.stopPropagation();
      this.toggleMenu(pauseBtn);
    };

    bar.append(text, dur, unmuteBtn, pauseBtn);
    controls.parentElement.insertBefore(bar, controls);
    this.banner = bar;
    return bar;
  }

  private updateBanner(): void {
    const bar = this.ensureBanner();
    if (!bar) return;
    bar.hidden = !this.active;
    if (this.durationTimer) clearInterval(this.durationTimer);
    this.durationTimer = undefined;
    if (this.active) {
      const renderDur = () => {
        if (!this.durationEl) return;
        const sec = Math.max(0, Math.floor((Date.now() - this.detector.startedAt) / 1000));
        this.durationEl.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
      };
      renderDur();
      this.durationTimer = setInterval(renderDur, 500);
    } else {
      this.closeMenu();
    }
  }

  private bindMicContextMenu(): void {
    const micBtn = document.getElementById("call-toggle-mic");
    if (!micBtn) return;
    micBtn.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      this.toggleMenu(micBtn);
    });
  }

  private closeMenu(restoreFocus = false): void {
    this.menuAbort?.abort();
    this.menuAbort = undefined;
    const anchor = this.menuAnchor;
    this.menuAnchor = undefined;
    this.menu?.remove();
    this.menu = undefined;
    if (restoreFocus && anchor?.isConnected) anchor.focus({ preventScroll: true });
  }

  private toggleMenu(anchor: HTMLElement): void {
    if (this.menu) { this.closeMenu(true); return; }
    const menu = document.createElement("div");
    menu.className = "muted-speaking-menu";
    menu.setAttribute("role", "menu");
    const add = (label: string, run: () => void) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.textContent = label;
      btn.onclick = () => { this.closeMenu(true); run(); };
      menu.append(btn);
    };
    add(t("auditUi.mutedSpeakingSnoozeUnmute"), () => {
      const ev = this.detector.setSnooze("until-unmute");
      if (ev?.type === "stop") this.setActive(false);
      this.sync();
    });
    add(t("auditUi.mutedSpeakingSnoozeCall"), () => {
      const ev = this.detector.setSnooze("call");
      if (ev?.type === "stop") this.setActive(false);
      this.sync();
    });
    const soundOn = this.deps.getState().soundEnabled;
    add(t(soundOn ? "auditUi.mutedSpeakingVisualOnly" : "auditUi.mutedSpeakingEnableSound"), () => {
      this.deps.onToggleSound(!soundOn);
    });
    add(t("auditUi.mutedSpeakingDisableForever"), () => {
      const ev = this.detector.setSnooze("never");
      if (ev?.type === "stop") this.setActive(false);
      this.deps.onDisableForever();
      this.sync();
    });
    const box = anchor.getBoundingClientRect();
    menu.style.position = "fixed";
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - 220, box.left))}px`;
    menu.style.bottom = `${Math.max(8, window.innerHeight - box.top + 6)}px`;
    menu.style.zIndex = "130";
    document.body.append(menu);
    this.menu = menu;
    this.menuAnchor = anchor;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    items[0]?.focus({ preventScroll: true });
    const abort = new AbortController();
    this.menuAbort = abort;
    menu.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeMenu(true);
      } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        const idx = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = ev.key === "ArrowDown"
          ? (idx + 1) % items.length
          : (idx - 1 + items.length) % items.length;
        items[next]?.focus({ preventScroll: true });
      }
    }, { signal: abort.signal });
    setTimeout(() => {
      if (abort.signal.aborted) return;
      window.addEventListener("pointerdown", (ev) => {
        if (this.menu && !this.menu.contains(ev.target as Node)) this.closeMenu(false);
      }, { signal: abort.signal });
    }, 0);
  }

  dispose(): void {
    this.closeMenu();
    if (this.durationTimer) clearInterval(this.durationTimer);
    this.durationTimer = undefined;
    this.detachAudio();
    if (this.micOwned) {
      this.micOwned = false;
      this.deps.rawMic.release("muted-speaking");
    }
    this.unsubMic?.();
    this.banner?.remove();
    this.banner = undefined;
  }
}
