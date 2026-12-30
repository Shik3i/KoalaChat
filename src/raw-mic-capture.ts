/**
 * Shared, reference-counted raw microphone capture (#99 Whisper + #101 Muted-Speaking).
 * Opens exactly ONE `getUserMedia` stream with echoCancellation/noiseSuppression/autoGainControl
 * disabled while any consumer is active, avoiding duplicate OS mic indicators, permission prompts,
 * and audio device contention across Electron/Windows/macOS.
 */
export type MediaDevicesLike = {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
};

export type RawMicListener = (stream: MediaStream | undefined) => void;

export class RawMicCapture {
  private readonly owners = new Set<string>();
  private readonly listeners = new Set<RawMicListener>();
  private stream?: MediaStream;
  private activeDeviceId?: string;
  private opening?: Promise<MediaStream | undefined>;
  private generation = 0;

  constructor(
    private readonly mediaDevices: MediaDevicesLike | undefined = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined,
  ) {}

  get currentStream(): MediaStream | undefined {
    return this.stream;
  }

  get refCount(): number {
    return this.owners.size;
  }

  onChange(listener: RawMicListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try { listener(this.stream); } catch {}
    }
  }

  async acquire(owner: string, deviceId?: string): Promise<MediaStream | undefined> {
    this.owners.add(owner);
    const normalized = deviceId || undefined;
    if (this.stream && this.activeDeviceId === normalized && this.stream.getAudioTracks().some((t) => t.readyState === "live")) {
      return this.stream;
    }
    if (this.stream && this.activeDeviceId !== normalized) {
      this.stopStream();
    }
    if (this.opening) return this.opening;
    if (!this.mediaDevices?.getUserMedia) return undefined;

    const gen = ++this.generation;
    const constraints: MediaStreamConstraints = {
      audio: {
        ...(normalized ? { deviceId: { exact: normalized } } : {}),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    };
    this.opening = this.mediaDevices.getUserMedia(constraints)
      .then((stream) => {
        if (gen !== this.generation || this.owners.size === 0) {
          for (const track of stream.getTracks()) track.stop();
          return undefined;
        }
        this.stream = stream;
        this.activeDeviceId = normalized;
        for (const track of stream.getAudioTracks()) {
          track.addEventListener("ended", () => {
            if (this.stream === stream) {
              this.stream = undefined;
              this.emit();
            }
          }, { once: true });
        }
        this.emit();
        return stream;
      })
      .catch(() => {
        if (gen === this.generation) {
          this.stream = undefined;
          this.emit();
        }
        return undefined;
      })
      .finally(() => {
        if (gen === this.generation) this.opening = undefined;
      });
    return this.opening;
  }

  release(owner: string): void {
    this.owners.delete(owner);
    if (this.owners.size === 0) {
      this.generation += 1;
      this.opening = undefined;
      this.stopStream();
    }
  }

  dispose(): void {
    this.owners.clear();
    this.generation += 1;
    this.opening = undefined;
    this.stopStream();
    this.listeners.clear();
  }

  private stopStream(): void {
    const prev = this.stream;
    this.stream = undefined;
    this.activeDeviceId = undefined;
    if (prev) {
      for (const track of prev.getTracks()) {
        try { track.stop(); } catch {}
      }
      this.emit();
    }
  }
}
