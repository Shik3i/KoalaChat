// F-52 "Stats for Nerds": turns WebRTC `getStats()` reports into the figures the call panel shows.
// Pure functions only, so they can be tested with fixture reports; polling and DOM live in call-stats-panel.ts.
import { t } from "./i18n";

/** One entry of an `RTCStatsReport`, as a plain object. */
export type MediaSource = "microphone" | "screen_share_audio" | "camera" | "screen_share";
export type StatEntry = { id: string; type: string; timestamp?: number; source?: MediaSource; trackId?: string; [key: string]: unknown };

/** One connection the call runs over: a peer in a mesh call, or one direction to the call server. */
export type StatsSource = {
  /** Stable key for this connection while the call runs. */
  id: string;
  /** The other person, once known. */
  userId?: string;
  server?: "upload" | "download";
  /** LiveKit publications with an attached track, even before RTP counters arrive. */
  tracks?: MediaSource[];
  connectionState?: string;
  iceConnectionState?: string;
  /** Missing once the connection is gone: the panel then keeps the last figures. */
  entries?: StatEntry[];
};

export type StreamMetrics = {
  present: boolean;
  kbps?: number;
  packets?: number;
  lossPct?: number;
  jitterMs?: number;
  level?: number;
  codec?: string;
  width?: number;
  height?: number;
  fps?: number;
  limitation?: string;
  keyframes?: number;
  nacks?: number;
  plis?: number;
  /** From the other side's receiver report (`remote-inbound-rtp`). */
  remoteLossPct?: number;
  remoteRttMs?: number;
};

export type ConnectionMetrics = {
  iceState?: string;
  dtlsState?: string;
  localType?: string;
  remoteType?: string;
  protocol?: string;
  relayProtocol?: string;
  relay?: boolean;
  rttMs?: number;
  outgoingKbps?: number;
  localAddress?: string;
  remoteAddress?: string;
};

export type PeerMetrics = {
  connection: ConnectionMetrics;
  audioIn: StreamMetrics;
  audioOut: StreamMetrics;
  videoIn: StreamMetrics;
  videoOut: StreamMetrics;
  scope?: "upload" | "download" | "participant";
  media?: { source: MediaSource; input: StreamMetrics; output: StreamMetrics }[];
};

const num = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const str = (value: unknown): string | undefined => typeof value === "string" && value ? value : undefined;
const kindOf = (entry: StatEntry) => str(entry.kind) ?? str(entry.mediaType);

/** Copies an `RTCStatsReport` into plain entries; reports from several tracks of one connection are merged by id. */
export function statEntries(...reports: (RTCStatsReport | undefined)[]): StatEntry[] {
  const merged = new Map<string, StatEntry>();
  for (const report of reports) {
    report?.forEach((value: unknown) => {
      const entry = value as StatEntry;
      if (entry && typeof entry.id === "string" && typeof entry.type === "string") merged.set(entry.id, { ...entry });
    });
  }
  return [...merged.values()];
}

const mediaSources: MediaSource[] = ["microphone", "screen_share_audio", "camera", "screen_share"];

function interval(streams: StatEntry[], previous: StatEntry[], bytesKey: string, packetsKey: string, inbound: boolean) {
  if (streams.length !== previous.length) return {};
  const byId = new Map(previous.map((entry) => [entry.id, entry]));
  let kbps: number | undefined = 0;
  let lossKnown = inbound;
  let lost = 0;
  let received = 0;
  for (const stream of streams) {
    const before = byId.get(stream.id);
    if (!before || stream.ssrc !== before.ssrc || stream.trackId !== before.trackId ||
        stream.trackIdentifier !== before.trackIdentifier || stream.mediaSourceId !== before.mediaSourceId) return {};
    const at = num(stream.timestamp);
    const previousAt = num(before.timestamp);
    if (at === undefined || previousAt === undefined || at <= previousAt) return {};
    const delta = (key: string) => {
      const current = num(stream[key]);
      const prior = num(before[key]);
      return current === undefined || prior === undefined ? undefined : current - prior;
    };
    const bytes = delta(bytesKey);
    const packets = delta(packetsKey);
    const loss = inbound ? delta("packetsLost") : undefined;
    if ((bytes ?? 0) < 0 || (packets ?? 0) < 0 || (loss ?? 0) < 0) return {};
    kbps = bytes === undefined || kbps === undefined ? undefined : kbps + bytes * 8 / (at - previousAt);
    if (packets === undefined || loss === undefined) lossKnown = false;
    received += packets ?? 0;
    lost += loss ?? 0;
  }
  return { kbps, lossPct: lossKnown && received + lost > 0 ? 100 * lost / (received + lost) : undefined };
}

function codecName(byId: Map<string, StatEntry>, entry: StatEntry | undefined): string | undefined {
  const codec = entry && byId.get(str(entry.codecId) ?? "");
  const mime = str(codec?.mimeType);
  return mime?.replace(/^(audio|video)\//iu, "");
}

function sum(entries: StatEntry[], key: string): number | undefined {
  const values = entries.map((entry) => num(entry[key])).filter((value): value is number => value !== undefined);
  return values.length ? values.reduce((a, b) => a + b, 0) : undefined;
}

function streamMetrics(
  entries: StatEntry[], byId: Map<string, StatEntry>, previous: StatEntry[] | undefined,
  direction: "in" | "out", kind: "audio" | "video", source?: MediaSource,
): StreamMetrics {
  const type = direction === "in" ? "inbound-rtp" : "outbound-rtp";
  const bytesKey = direction === "in" ? "bytesReceived" : "bytesSent";
  const packetsKey = direction === "in" ? "packetsReceived" : "packetsSent";
  const matches = (entry: StatEntry) => entry.type === type && kindOf(entry) === kind && (!source || entry.source === source);
  const streams = entries.filter(matches);
  if (!streams.length) return { present: false };
  // The stream that carries the most (the top simulcast layer, the live transceiver) names codec and picture size.
  const main = [...streams].sort((a, b) =>
    (num(b.frameWidth) ?? 0) - (num(a.frameWidth) ?? 0) || (num(b[bytesKey]) ?? 0) - (num(a[bytesKey]) ?? 0))[0];
  const result: StreamMetrics = {
    present: source !== undefined || streams.some((entry) => (num(entry[bytesKey]) ?? 0) > 0 || (num(entry[packetsKey]) ?? 0) > 0),
    packets: sum(streams, packetsKey),
    codec: codecName(byId, main),
    width: num(main.frameWidth),
    height: num(main.frameHeight),
    fps: num(main.framesPerSecond),
    nacks: sum(streams, "nackCount"),
    plis: sum(streams, "pliCount"),
    keyframes: sum(streams, direction === "in" ? "keyFramesDecoded" : "keyFramesEncoded"),
  };
  if (direction === "in") {
    const jitters = streams.map((entry) => num(entry.jitter)).filter((value): value is number => value !== undefined);
    if (jitters.length) result.jitterMs = Math.max(...jitters) * 1000;
    const levels = streams.map((entry) => num(entry.audioLevel)).filter((value): value is number => value !== undefined);
    if (levels.length) result.level = Math.max(...levels);
  } else {
    const limitation = str(main.qualityLimitationReason);
    if (limitation) result.limitation = limitation;
    result.level = num(byId.get(str(main.mediaSourceId) ?? "")?.audioLevel);
    const remote = entries.filter((entry) => entry.type === "remote-inbound-rtp" && kindOf(entry) === kind &&
      (!source || entry.source === source));
    const fractions = remote.map((entry) => num(entry.fractionLost)).filter((value): value is number => value !== undefined);
    if (fractions.length) result.remoteLossPct = Math.max(...fractions) * 100;
    const rtts = remote.map((entry) => num(entry.roundTripTime)).filter((value): value is number => value !== undefined);
    if (rtts.length) result.remoteRttMs = Math.max(...rtts) * 1000;
  }
  if (previous) Object.assign(result, interval(streams, previous.filter(matches), bytesKey, packetsKey, direction === "in"));
  return result;
}

function candidateAddress(candidate: StatEntry | undefined): string | undefined {
  const address = str(candidate?.address) ?? str(candidate?.ip);
  if (!address) return undefined;
  const port = num(candidate?.port);
  const host = address.includes(":") ? `[${address}]` : address;
  return port !== undefined ? `${host}:${port}` : host;
}

function connectionMetrics(entries: StatEntry[], byId: Map<string, StatEntry>): ConnectionMetrics {
  const transport = entries.find((entry) => entry.type === "transport" && str(entry.selectedCandidatePairId)) ??
    entries.find((entry) => entry.type === "transport");
  const pair = byId.get(str(transport?.selectedCandidatePairId) ?? "") ??
    entries.find((entry) => entry.type === "candidate-pair" && entry.selected === true) ??
    entries.find((entry) => entry.type === "candidate-pair" && entry.nominated === true && entry.state === "succeeded");
  const local = byId.get(str(pair?.localCandidateId) ?? "");
  const remote = byId.get(str(pair?.remoteCandidateId) ?? "");
  const localType = str(local?.candidateType);
  const remoteType = str(remote?.candidateType);
  const rtt = num(pair?.currentRoundTripTime);
  const outgoing = num(pair?.availableOutgoingBitrate);
  return {
    iceState: str(transport?.iceState),
    dtlsState: str(transport?.dtlsState),
    localType,
    remoteType,
    protocol: str(local?.protocol),
    relayProtocol: str(local?.relayProtocol),
    relay: localType || remoteType ? localType === "relay" || remoteType === "relay" : undefined,
    rttMs: rtt !== undefined ? rtt * 1000 : undefined,
    outgoingKbps: outgoing !== undefined ? outgoing / 1000 : undefined,
    localAddress: candidateAddress(local),
    remoteAddress: candidateAddress(remote),
  };
}

/** Figures for one connection; `previous` is the report from the last poll and turns totals into rates. */
export function summarizeStats(entries: StatEntry[], previous?: StatEntry[], source?: StatsSource): PeerMetrics {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const tracks = source?.tracks;
  return {
    connection: tracks && !source?.server ? {} : connectionMetrics(entries, byId),
    scope: source?.server ?? (tracks ? "participant" : undefined),
    audioIn: streamMetrics(entries, byId, previous, "in", "audio"),
    audioOut: streamMetrics(entries, byId, previous, "out", "audio"),
    videoIn: streamMetrics(entries, byId, previous, "in", "video"),
    videoOut: streamMetrics(entries, byId, previous, "out", "video"),
    media: tracks && mediaSources.map((kind) => {
      const audio = kind === "microphone" || kind === "screen_share_audio";
      const input = streamMetrics(entries, byId, previous, "in", audio ? "audio" : "video", kind);
      const output = streamMetrics(entries, byId, previous, "out", audio ? "audio" : "video", kind);
      if (tracks.includes(kind)) (source?.server === "upload" ? output : input).present = true;
      return { source: kind, input, output };
    }),
  };
}

/** The best ping we know: the selected candidate pair, else the other side's receiver report. */
export function pingMs(metrics: PeerMetrics): number | undefined {
  return metrics.connection.rttMs ?? metrics.audioOut.remoteRttMs ?? metrics.videoOut.remoteRttMs;
}

/** Inbound loss across audio and video in this interval. */
export function lossPct(metrics: PeerMetrics): number | undefined {
  const values = [metrics.audioIn.lossPct, metrics.videoIn.lossPct].filter((value): value is number => value !== undefined);
  return values.length ? Math.max(...values) : undefined;
}

export function totalKbps(metrics: PeerMetrics, direction: "in" | "out"): number | undefined {
  const parts = direction === "in" ? [metrics.audioIn.kbps, metrics.videoIn.kbps] : [metrics.audioOut.kbps, metrics.videoOut.kbps];
  const values = parts.filter((value): value is number => value !== undefined);
  return values.length ? values.reduce((a, b) => a + b, 0) : undefined;
}

/** A missing value is a dash, never a zero. */
export function formatValue(value: number | undefined, unit = "", digits = 0): string {
  if (value === undefined || !Number.isFinite(value)) return "–";
  const text = value.toFixed(digits);
  return unit ? `${text} ${unit}` : text;
}

export type QualityLevel = "good" | "warn" | "bad" | "unknown";
export type TrendDirection = "up" | "down" | "flat";

/** Thresholds aligned with real-time voice/video UX expectations. */
export function pingQuality(ms: number | undefined): QualityLevel {
  if (ms === undefined || !Number.isFinite(ms)) return "unknown";
  return ms < 60 ? "good" : ms <= 150 ? "warn" : "bad";
}

export function lossQuality(pct: number | undefined): QualityLevel {
  if (pct === undefined || !Number.isFinite(pct)) return "unknown";
  return pct < 1 ? "good" : pct <= 5 ? "warn" : "bad";
}

export function jitterQuality(ms: number | undefined): QualityLevel {
  if (ms === undefined || !Number.isFinite(ms)) return "unknown";
  return ms < 20 ? "good" : ms <= 50 ? "warn" : "bad";
}

/**
 * Simplified ITU-T G.107 E-model approximation for conversational voice quality (MOS 1.0–4.5).
 * Returns `undefined` when neither RTT nor packet loss is available yet.
 */
export function estimateMos(metrics: PeerMetrics): number | undefined {
  const rtt = pingMs(metrics);
  const loss = lossPct(metrics) ?? metrics.audioOut.remoteLossPct;
  const jitter = metrics.audioIn.jitterMs ?? 0;
  if (rtt === undefined && loss === undefined) return undefined;
  const effectiveLatency = (rtt ?? 0) / 2 + jitter * 2 + 10;
  let r = 93.2;
  r -= effectiveLatency < 160 ? effectiveLatency / 40 : (effectiveLatency - 120) / 10;
  r -= Math.max(0, Math.min(100, loss ?? 0)) * 2.5;
  r = Math.max(0, Math.min(100, r));
  if (r <= 0) return 1.0;
  const mos = 1 + 0.035 * r + r * (r - 60) * (100 - r) * 7e-6;
  return Math.max(1.0, Math.min(4.5, mos));
}

export function mosQuality(mos: number | undefined): QualityLevel {
  if (mos === undefined || !Number.isFinite(mos)) return "unknown";
  return mos >= 4.0 ? "good" : mos >= 3.3 ? "warn" : "bad";
}

export function overallQuality(metrics: PeerMetrics): QualityLevel {
  const levels = [
    pingQuality(pingMs(metrics)),
    lossQuality(lossPct(metrics)),
    jitterQuality(metrics.audioIn.jitterMs),
  ].filter((level) => level !== "unknown");
  if (!levels.length) return "unknown";
  if (levels.includes("bad")) return "bad";
  if (levels.includes("warn")) return "warn";
  return "good";
}

/** Compares the latest reading with the average of up to 5 prior samples. */
export function trendDirection(values: readonly (number | undefined)[], minDelta = 1): TrendDirection {
  const known = values.filter((value): value is number => value !== undefined && Number.isFinite(value));
  if (known.length < 2) return "flat";
  const latest = known[known.length - 1];
  const window = known.slice(Math.max(0, known.length - 6), known.length - 1);
  const avg = window.reduce((sum, v) => sum + v, 0) / window.length;
  const delta = latest - avg;
  if (Math.abs(delta) < minDelta) return "flat";
  return delta > 0 ? "up" : "down";
}

export function seriesStats(values: readonly (number | undefined)[]): {
  min?: number; avg?: number; max?: number; latest?: number;
} {
  const known = values.filter((value): value is number => value !== undefined && Number.isFinite(value));
  if (!known.length) return {};
  return {
    min: Math.min(...known),
    avg: known.reduce((sum, v) => sum + v, 0) / known.length,
    max: Math.max(...known),
    latest: known[known.length - 1],
  };
}

/** Safe 0–100 bar width for WebRTC `audioLevel` (0.0–1.0). */
export function audioLevelPct(level: number | undefined): number {
  if (level === undefined || !Number.isFinite(level) || level <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(level * 100)));
}

export function formatRoute(connection: ConnectionMetrics): string {
  if (connection.relay === undefined) return "–";
  const local = [connection.localType, connection.relayProtocol ?? connection.protocol].filter(Boolean).join("/");
  const route = connection.relay ? t("callStats.viaTurn") : t("callStats.direct");
  return `${route} (${local || "–"} → ${connection.remoteType ?? "–"})`;
}

export function formatResolution(stream: StreamMetrics): string {
  if (!stream.width || !stream.height) return "–";
  return `${stream.width}×${stream.height}${stream.fps !== undefined ? ` @ ${formatValue(stream.fps, "fps")}` : ""}`;
}

export type StatsLine = { label: string; value: string };

/** The rows of one connection, in the order the panel and the copied report list them. */
export function statsLines(metrics: PeerMetrics, includeAddresses = false): { section: string; lines: StatsLine[] }[] {
  const { connection, audioIn, audioOut, videoIn, videoOut } = metrics;
  const sections: { section: string; lines: StatsLine[] }[] = [{
    section: t("callStats.connection"),
    lines: [
      { label: t("callStats.ice"), value: [connection.iceState, connection.dtlsState && `DTLS ${connection.dtlsState}`].filter(Boolean).join(" · ") || "–" },
      { label: t("callStats.route"), value: formatRoute(connection) },
      { label: t(metrics.scope ? "callStats.serverPing" : "callStats.ping"), value: formatValue(pingMs(metrics), "ms") },
      { label: t("callStats.outgoingBudget"), value: formatValue(connection.outgoingKbps, "kbit/s") },
      ...(includeAddresses ? [{ label: t("callStats.addresses"), value: `${connection.localAddress ?? "–"} → ${connection.remoteAddress ?? "–"}` }] : []),
    ],
  }];
  if (metrics.scope === "participant") sections.length = 0;
  if (metrics.media) {
    for (const { source, input, output } of metrics.media) {
      const stream = output.present ? output : input;
      sections.push({
        section: t(`callStats.media.${source}`),
        lines: [
          { label: t("callStats.track"), value: t(stream.present ? "callStats.trackPresent" : "callStats.trackMissing") },
          ...(stream.present ? [
            { label: t("callStats.bitrate"), value: formatValue(stream.kbps, "kbit/s") },
            { label: t("callStats.loss"), value: formatValue(output.present ? stream.remoteLossPct : stream.lossPct, "%", 1) },
            { label: t("callStats.codec"), value: stream.codec ?? "–" },
            source === "microphone" || source === "screen_share_audio"
              ? { label: t("callStats.level"), value: formatValue(stream.level, "", 2) }
              : { label: t(output.present ? "callStats.resolutionOut" : "callStats.resolutionIn"), value: formatResolution(stream) },
          ] : []),
        ],
      });
    }
    return sections;
  }
  if (metrics.scope === "download") return sections;
  sections.push({
    section: t("callStats.audio"),
    lines: [
      { label: t("callStats.bitrateInOut"), value: `${formatValue(audioIn.kbps, "kbit/s")} / ${formatValue(audioOut.kbps, "kbit/s")}` },
      { label: t("callStats.packetsInOut"), value: `${formatValue(audioIn.packets)} / ${formatValue(audioOut.packets)}` },
      { label: t("callStats.lossInOut"), value: `${formatValue(audioIn.lossPct, "%", 1)} / ${formatValue(audioOut.remoteLossPct, "%", 1)}` },
      { label: t("callStats.jitter"), value: formatValue(audioIn.jitterMs, "ms") },
      { label: t("callStats.levelInOut"), value: `${formatValue(audioIn.level, "", 2)} / ${formatValue(audioOut.level, "", 2)}` },
      { label: t("callStats.codec"), value: audioIn.codec ?? audioOut.codec ?? "–" },
    ],
  });
  if (videoIn.present || videoOut.present) {
    sections.push({
      section: t("callStats.video"),
      lines: [
        { label: t("callStats.resolutionIn"), value: formatResolution(videoIn) },
        { label: t("callStats.resolutionOut"), value: formatResolution(videoOut) },
        { label: t("callStats.bitrateInOut"), value: `${formatValue(videoIn.kbps, "kbit/s")} / ${formatValue(videoOut.kbps, "kbit/s")}` },
        { label: t("callStats.lossInOut"), value: `${formatValue(videoIn.lossPct, "%", 1)} / ${formatValue(videoOut.remoteLossPct, "%", 1)}` },
        { label: t("callStats.limitation"), value: videoOut.limitation ? limitationLabel(videoOut.limitation) : "–" },
        { label: t("callStats.keyframesNackPli"), value: `${formatValue(videoIn.keyframes ?? videoOut.keyframes)} · ${formatValue(videoIn.nacks ?? videoOut.nacks)} · ${formatValue(videoIn.plis ?? videoOut.plis)}` },
        { label: t("callStats.codec"), value: videoIn.codec ?? videoOut.codec ?? "–" },
      ],
    });
  }
  return sections;
}

function limitationLabel(reason: string): string {
  return reason === "cpu" ? t("callStats.limitCpu") : reason === "bandwidth" ? t("callStats.limitBandwidth")
    : reason === "none" ? t("callStats.limitNone") : reason;
}

export type ReportInput = {
  at: Date;
  app?: { version?: string; platform?: string; arch?: string; electron?: string };
  mode: string;
  duration?: string;
  phase: string;
  switches: string[];
  peers: { name: string; connectionState?: string; metrics?: PeerMetrics }[];
  includeAddresses: boolean;
};

/** A compact text block for bug reports. Addresses appear only when the user allowed them for this copy. */
export function buildStatsReport(input: ReportInput): string {
  const app = input.app;
  const lines = [
    `KoalaChat – ${t("callStats.reportTitle")}`,
    `${t("callStats.reportTime")}: ${input.at.toISOString()}`,
    `${t("callStats.reportApp")}: ${[app?.version, [app?.platform, app?.arch].filter(Boolean).join(" "), app?.electron && `Electron ${app.electron}`].filter(Boolean).join(" · ") || "–"}`,
    `${t("callStats.reportMode")}: ${input.mode}`,
    `${t("callStats.reportDuration")}: ${input.duration || "–"}`,
    `${t("callStats.reportPhase")}: ${input.phase}`,
    `${t("callStats.reportSwitches")}: ${input.switches.join(", ") || "–"}`,
  ];
  for (const peer of input.peers) {
    lines.push("", `## ${peer.name} (${peer.connectionState ?? "–"})`);
    if (!peer.metrics) { lines.push(t("callStats.noData")); continue; }
    for (const { section, lines: rows } of statsLines(peer.metrics, input.includeAddresses)) {
      lines.push(`[${section}]`);
      for (const row of rows) lines.push(`${row.label}: ${row.value}`);
    }
  }
  return lines.join("\n");
}
