/**
 * EWMA download speed and ETA formatter for extension cards (#98 & 1-click AI setup).
 */

export class DownloadRateTracker {
  private ewmaBps = 0;
  private lastBytes = 0;
  private lastAt = 0;

  constructor(private readonly alpha = 0.25) {}

  reset(): void {
    this.ewmaBps = 0;
    this.lastBytes = 0;
    this.lastAt = 0;
  }

  update(receivedBytes: number, totalBytes: number, now = Date.now()): {
    bytesPerSec: number;
    etaSeconds?: number;
  } {
    if (this.lastAt > 0 && now > this.lastAt && receivedBytes >= this.lastBytes) {
      const inst = ((receivedBytes - this.lastBytes) * 1000) / (now - this.lastAt);
      this.ewmaBps = this.ewmaBps === 0 ? inst : this.ewmaBps * (1 - this.alpha) + inst * this.alpha;
    }
    this.lastBytes = receivedBytes;
    this.lastAt = now;
    const remaining = Math.max(0, totalBytes - receivedBytes);
    const etaSeconds = this.ewmaBps > 0 && remaining > 0 ? Math.ceil(remaining / this.ewmaBps) : undefined;
    return { bytesPerSec: Math.round(this.ewmaBps), etaSeconds };
  }
}

export function formatDownloadMeta(bytesPerSec: number, etaSeconds?: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "";
  const speed = bytesPerSec >= 1_048_576
    ? `${(bytesPerSec / 1_048_576).toFixed(1)} MB/s`
    : `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
  if (etaSeconds === undefined || !Number.isFinite(etaSeconds)) return speed;
  if (etaSeconds < 60) return `${speed} · ~${etaSeconds} s`;
  const m = Math.floor(etaSeconds / 60);
  const s = etaSeconds % 60;
  return `${speed} · ~${m}:${String(s).padStart(2, "0")} min`;
}
