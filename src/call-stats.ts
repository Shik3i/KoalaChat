// F-52 "Stats for Nerds": turns WebRTC `getStats()` reports into the figures the call panel shows.
// Pure functions only, so they can be tested with fixture reports; polling and DOM live in call-stats-panel.ts.
import { t } from "./i18n";

/** One entry of an `RTCStatsReport`, as a plain object. */
export type StatEntry = { id: string; type: string; timestamp?: number; [key: string]: unknown };

/** One connection the call runs over: a peer in a mesh call, or one direction to the call server. */
export type StatsSource = {
  /** Stable key for this connection while the call runs. */
  id: string;
  /** The other person, once known. */
  userId?: string;
  /** The own uplink to a call server rather than a connection to one person. */
  uplink?: boolean;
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
};

type Totals = { at?: number; bytes: number; packets: number; lost: number; count: number };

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

function totals(entries: StatEntry[], type: string, kind: string, bytesKey: string, packetsKey: string): Totals {
  const result: Totals = { bytes: 0, packets: 0, lost: 0, count: 0 };
  for (const entry of entries) {
    if (entry.type !== type || kindOf(entry) !== kind) continue;
    result.count++;
    result.bytes += num(entry[bytesKey]) ?? 0;
    result.packets += num(entry[packetsKey]) ?? 0;
    result.lost += num(entry.packetsLost) ?? 0;
    const at = num(entry.timestamp);
    if (at !== undefined) result.at = Math.max(result.at ?? 0, at);
  }
  return result;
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
  direction: "in" | "out", kind: "audio" | "video",
): StreamMetrics {
  const type = direction === "in" ? "inbound-rtp" : "outbound-rtp";
  const bytesKey = direction === "in" ? "bytesReceived" : "bytesSent";
  const packetsKey = direction === "in" ? "packetsReceived" : "packetsSent";
  const streams = entries.filter((entry) => entry.type === type && kindOf(entry) === kind);
  const now = totals(entries, type, kind, bytesKey, packetsKey);
  if (!streams.length) return { present: false };
  // The stream that carries the most (the top simulcast layer, the live transceiver) names codec and picture size.
  const main = [...streams].sort((a, b) =>
    (num(b.frameWidth) ?? 0) - (num(a.frameWidth) ?? 0) || (num(b[bytesKey]) ?? 0) - (num(a[bytesKey]) ?? 0))[0];
  const result: StreamMetrics = {
    present: now.bytes > 0 || now.packets > 0,
    packets: now.packets,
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
    const source = byId.get(str(main.mediaSourceId) ?? "");
    if (num(source?.audioLevel) !== undefined) result.level = num(source?.audioLevel);
    const remote = entries.filter((entry) => entry.type === "remote-inbound-rtp" && kindOf(entry) === kind);
    const fractions = remote.map((entry) => num(entry.fractionLost)).filter((value): value is number => value !== undefined);
    if (fractions.length) result.remoteLossPct = Math.max(...fractions) * 100;
    const rtts = remote.map((entry) => num(entry.roundTripTime)).filter((value): value is number => value !== undefined);
    if (rtts.length) result.remoteRttMs = Math.max(...rtts) * 1000;
  }
  if (previous) {
    const before = totals(previous, type, kind, bytesKey, packetsKey);
    const elapsed = now.at !== undefined && before.at !== undefined ? now.at - before.at : 0;
    const bytes = now.bytes - before.bytes;
    // A stream that went away or restarted makes the totals jump back: no figure beats a wrong one.
    if (elapsed > 0 && bytes >= 0 && before.count === now.count) result.kbps = bytes * 8 / elapsed;
    if (direction === "in" && before.count === now.count) {
      const lost = now.lost - before.lost;
      const received = now.packets - before.packets;
      if (lost >= 0 && received >= 0 && lost + received > 0) result.lossPct = lost / (lost + received) * 100;
    }
  }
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
export function summarizeStats(entries: StatEntry[], previous?: StatEntry[]): PeerMetrics {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return {
    connection: connectionMetrics(entries, byId),
    audioIn: streamMetrics(entries, byId, previous, "in", "audio"),
    audioOut: streamMetrics(entries, byId, previous, "out", "audio"),
    videoIn: streamMetrics(entries, byId, previous, "in", "video"),
    videoOut: streamMetrics(entries, byId, previous, "out", "video"),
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
      { label: t("callStats.ping"), value: formatValue(pingMs(metrics), "ms") },
      { label: t("callStats.outgoingBudget"), value: formatValue(connection.outgoingKbps, "kbit/s") },
      ...(includeAddresses ? [{ label: t("callStats.addresses"), value: `${connection.localAddress ?? "–"} → ${connection.remoteAddress ?? "–"}` }] : []),
    ],
  }, {
    section: t("callStats.audio"),
    lines: [
      { label: t("callStats.bitrateInOut"), value: `${formatValue(audioIn.kbps, "kbit/s")} / ${formatValue(audioOut.kbps, "kbit/s")}` },
      { label: t("callStats.packetsInOut"), value: `${formatValue(audioIn.packets)} / ${formatValue(audioOut.packets)}` },
      { label: t("callStats.lossInOut"), value: `${formatValue(audioIn.lossPct, "%", 1)} / ${formatValue(audioOut.remoteLossPct, "%", 1)}` },
      { label: t("callStats.jitter"), value: formatValue(audioIn.jitterMs, "ms") },
      { label: t("callStats.levelInOut"), value: `${formatValue(audioIn.level, "", 2)} / ${formatValue(audioOut.level, "", 2)}` },
      { label: t("callStats.codec"), value: audioIn.codec ?? audioOut.codec ?? "–" },
    ],
  }];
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
