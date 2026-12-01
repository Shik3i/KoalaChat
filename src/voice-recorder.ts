export type VoiceRecorderState = "idle" | "recording" | "paused" | "recorded";

export type VoiceRecordingResult = {
  file: File;
  durationMs: number;
  previewUrl: string;
};

/** Manages microphone capture and local audio preview before encrypted upload. */
export class VoiceRecorder {
  private mediaStream?: MediaStream;
  private recorder?: MediaRecorder;
  private chunks: Blob[] = [];
  private state: VoiceRecorderState = "idle";
  private baseMime = "audio/webm";
  private elapsedMs = 0;
  private activeSince = 0;
  private result?: VoiceRecordingResult;

  get status(): VoiceRecorderState {
    return this.state;
  }

  currentDurationMs(): number {
    if (this.state === "recording" && this.activeSince > 0) {
      return this.elapsedMs + (Date.now() - this.activeSince);
    }
    return this.result?.durationMs ?? this.elapsedMs;
  }

  recordingResult(): VoiceRecordingResult | undefined {
    return this.result;
  }

  async start(): Promise<void> {
    this.cancel();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      throw new Error("Mikrofonaufnahme wird in dieser Umgebung nicht unterstützt.");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error("Mikrofonzugriff verweigert oder kein Mikrofon verfügbar.");
    }
    const candidates = [
      { full: "audio/webm;codecs=opus", base: "audio/webm" },
      { full: "audio/webm", base: "audio/webm" },
      { full: "audio/ogg;codecs=opus", base: "audio/ogg" },
      { full: "audio/ogg", base: "audio/ogg" },
      { full: "audio/mp4", base: "audio/mp4" },
    ];
    const selected = candidates.find((c) => {
      try { return MediaRecorder.isTypeSupported(c.full); } catch { return false; }
    });
    this.mediaStream = stream;
    this.chunks = [];
    this.elapsedMs = 0;
    this.baseMime = selected?.base ?? "audio/webm";
    try {
      this.recorder = selected ? new MediaRecorder(stream, { mimeType: selected.full }) : new MediaRecorder(stream);
    } catch {
      this.stopStream();
      throw new Error("Audio-Aufnahme konnte nicht gestartet werden.");
    }
    this.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) this.chunks.push(event.data);
    };
    this.recorder.start(250);
    this.activeSince = Date.now();
    this.state = "recording";
  }

  pause() {
    if (this.state !== "recording" || !this.recorder) return;
    this.elapsedMs += Date.now() - this.activeSince;
    this.activeSince = 0;
    if (typeof this.recorder.pause === "function") this.recorder.pause();
    this.state = "paused";
  }

  resume() {
    if (this.state !== "paused" || !this.recorder) return;
    if (typeof this.recorder.resume === "function") this.recorder.resume();
    this.activeSince = Date.now();
    this.state = "recording";
  }

  async finishPreview(): Promise<VoiceRecordingResult> {
    if (this.state === "recorded" && this.result) return this.result;
    if (!this.recorder || (this.state !== "recording" && this.state !== "paused")) {
      throw new Error("Keine aktive Aufnahme vorhanden.");
    }
    const recorder = this.recorder;
    const totalMs = Math.max(250, this.currentDurationMs());
    if (recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        const previousStop = recorder.onstop;
        recorder.onstop = (ev) => {
          previousStop?.call(recorder, ev);
          resolve();
        };
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });
    }
    this.stopStream();
    this.recorder = undefined;
    const ext = this.baseMime.includes("ogg") ? "ogg" : this.baseMime.includes("mp4") ? "m4a" : "webm";
    const blob = new Blob(this.chunks, { type: this.baseMime });
    const file = new File([blob], `sprachnachricht-${Date.now()}.${ext}`, { type: this.baseMime });
    const previewUrl = URL.createObjectURL(blob);
    this.result = { file, durationMs: totalMs, previewUrl };
    this.state = "recorded";
    return this.result;
  }

  cancel() {
    if (this.recorder && this.recorder.state !== "inactive") {
      try { this.recorder.stop(); } catch {}
    }
    this.stopStream();
    this.recorder = undefined;
    this.chunks = [];
    this.elapsedMs = 0;
    this.activeSince = 0;
    if (this.result) {
      URL.revokeObjectURL(this.result.previewUrl);
      this.result = undefined;
    }
    this.state = "idle";
  }

  private stopStream() {
    for (const track of this.mediaStream?.getTracks() ?? []) {
      try { track.stop(); } catch {}
    }
    this.mediaStream = undefined;
  }
}

export function formatAudioDuration(ms?: number): string {
  const seconds = Math.max(0, Math.round((ms ?? 0) / 1000));
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}
