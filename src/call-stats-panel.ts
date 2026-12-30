// F-52 "Stats for Nerds": a color-coded diagnostics dashboard under the call header with KPI cards,
// directional arrows, trend indicators, route pipeline, live VU bars, and gradient SVG area charts.
// `getStats()` runs about once a second, and only while the panel is open.
import type { ActiveCallState } from "./connector";
import {
  audioLevelPct, buildStatsReport, estimateMos, formatResolution, formatRoute, formatValue,
  jitterQuality, lossPct, lossQuality, mosQuality, overallQuality, pingMs, pingQuality,
  seriesStats, summarizeStats, totalKbps, trendDirection,
  type PeerMetrics, type QualityLevel, type StatEntry, type StatsSource, type TrendDirection,
} from "./call-stats";
import { t } from "./i18n";

type AppInfo = { version?: string; platform?: string; arch?: string; electron?: string };
type Deps = {
  stats: () => Promise<StatsSource[]> | undefined;
  call: () => ActiveCallState | undefined;
  memberName: (roomId: string, userId: string) => string;
  copy: (text: string) => Promise<void>;
  appInfo: () => Promise<AppInfo | undefined>;
};
type HistoryPoint = {
  ping?: number;
  loss?: number;
  kbpsIn?: number;
  kbpsOut?: number;
  jitter?: number;
};
type Peer = {
  source: StatsSource;
  previous?: StatEntry[];
  metrics?: PeerMetrics;
  history: HistoryPoint[];
  view?: HTMLDetailsElement;
};

const historyLength = 60;
const pollMs = 1000;
let deps: Deps | undefined;
let open = false;
let callId = "";
let timer: ReturnType<typeof setInterval> | undefined;
let polling = false;
let polls = 0;
const peers = new Map<string, Peer>();

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const safeSvgId = (raw: string) => raw.replace(/[^a-z0-9_-]/giu, "_").slice(0, 32);

function trendGlyph(dir: TrendDirection): string {
  return dir === "up" ? "↗" : dir === "down" ? "↘" : "→";
}

/** For latency/loss/jitter: going down is good, going up is worse. */
function metricTrendTone(dir: TrendDirection, lowerIsBetter: boolean): QualityLevel | "neutral" {
  if (dir === "flat") return "neutral";
  if (lowerIsBetter) return dir === "down" ? "good" : "bad";
  return dir === "up" ? "good" : "warn";
}

function mosLabel(mos: number | undefined): string {
  if (mos === undefined) return "–";
  if (mos >= 4.0) return t("callStats.qualityExcellent");
  if (mos >= 3.6) return t("callStats.qualityGood");
  if (mos >= 3.1) return t("callStats.qualityFair");
  return t("callStats.qualityPoor");
}

function limitationLabel(reason: string | undefined): string {
  if (!reason || reason === "none") return t("callStats.limitNone");
  if (reason === "cpu") return t("callStats.limitCpu");
  if (reason === "bandwidth") return t("callStats.limitBandwidth");
  return reason;
}

function mk<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(text: string, level: QualityLevel | "neutral" = "neutral"): HTMLElement {
  const node = mk("span", "call-stats-badge", text);
  node.dataset.tone = level;
  return node;
}

function trendBadge(dir: TrendDirection, lowerIsBetter: boolean, label: string): HTMLElement {
  const node = mk("span", "call-stats-trend-pill", trendGlyph(dir));
  node.dataset.tone = metricTrendTone(dir, lowerIsBetter);
  node.title = label;
  node.setAttribute("aria-label", label);
  return node;
}

export function bindCallStats(options: Deps) {
  if (deps) { deps = options; return; }
  deps = options;
  el("call-toggle-stats").addEventListener("click", () => {
    open = !open;
    syncCallStats(deps?.call());
    if (open) void poll();
  });
  el("call-stats-copy").addEventListener("click", () => void copyReport());
}

function reset() {
  open = false;
  stopTimer();
  peers.clear();
  el("call-stats-peers").replaceChildren();
  el("call-stats-copied").textContent = "";
  el<HTMLInputElement>("call-stats-addresses").checked = false;
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = undefined;
}

/** Called on every call panel render: the flap's state lives only as long as its call. */
export function syncCallStats(call: ActiveCallState | undefined) {
  const button = el("call-toggle-stats");
  const section = el("call-stats");
  const panel = el("call-panel");
  if (!call || call.callId !== callId) {
    if (open || peers.size) reset();
    callId = call?.callId ?? "";
  }
  const incoming = call?.direction === "incoming" && call.phase === "ringing";
  button.hidden = !call || incoming || (call.phase === "ended" && !open);
  button.setAttribute("aria-pressed", String(open));
  const label = open ? t("callStats.hide") : t("callStats.show");
  button.title = label;
  button.setAttribute("aria-label", label);
  section.hidden = !open || !call;
  panel.dataset.stats = String(!section.hidden);
  if (section.hidden || document.hidden || panel.dataset.view === "collapsed") stopTimer();
  else if (!timer) timer = setInterval(() => void poll(), pollMs);
  section.dataset.polls = String(polls);
}

async function poll() {
  const call = deps?.call();
  const panel = document.getElementById("call-panel");
  if (!open || !call || polling || document.hidden || panel?.dataset.view === "collapsed") return;
  const request = deps?.stats();
  if (!request) return;
  polling = true;
  polls++;
  try {
    const sources = await request.catch(() => [] as StatsSource[]);
    if (!open || deps?.call()?.callId !== call.callId) return;
    // An empty answer means the connections are gone: the last figures stay as they are.
    if (sources.length) {
      const ids = new Set(sources.map((source) => source.id));
      for (const [id, peer] of peers) if (!ids.has(id)) { peer.view?.remove(); peers.delete(id); }
    }
    for (const source of sources) {
      const peer = peers.get(source.id) ?? { source, history: [] };
      peers.set(source.id, peer);
      peer.source = { ...source, entries: undefined };
      if (!source.entries) continue;
      peer.metrics = summarizeStats(source.entries, peer.previous, source);
      peer.previous = source.entries;
      peer.history.push({
        ping: pingMs(peer.metrics),
        loss: lossPct(peer.metrics),
        kbpsIn: totalKbps(peer.metrics, "in"),
        kbpsOut: totalKbps(peer.metrics, "out"),
        jitter: peer.metrics.audioIn.jitterMs,
      });
      if (peer.history.length > historyLength) peer.history.shift();
    }
    render(call);
  } finally {
    polling = false;
    el("call-stats").dataset.polls = String(polls);
  }
}

function peerName(call: ActiveCallState, source: StatsSource): string {
  if (source.server) return t(source.server === "upload" ? "callStats.uplink" : "callStats.downlink");
  if (!source.userId) return call.peerName || t("callStats.otherSide");
  return deps?.memberName(call.roomId, source.userId) || source.userId;
}

function stateLabel(source: StatsSource): string {
  return source.connectionState ?? source.iceConnectionState ?? "–";
}

function stateTone(state: string): QualityLevel | "neutral" {
  if (state === "connected" || state === "completed") return "good";
  if (state === "connecting" || state === "checking" || state === "new") return "warn";
  if (state === "failed" || state === "disconnected" || state === "closed") return "bad";
  return "neutral";
}

function render(call: ActiveCallState) {
  const list = el("call-stats-peers");
  const single = peers.size === 1;
  el("call-stats").dataset.single = String(single);
  el("call-stats-empty").hidden = peers.size > 0;
  for (const [id, peer] of peers) {
    let view = peer.view;
    if (!view) {
      view = document.createElement("details");
      view.className = "call-stats-peer";
      view.dataset.peer = id;
      view.open = single;
      view.innerHTML = `<summary>
        <span class="call-stats-name-wrap"><i class="call-stats-dot" aria-hidden="true"></i><span class="call-stats-name"></span></span>
        <span data-cell="state" class="call-stats-state-pill"></span>
        <span data-cell="ping" class="call-stats-metric-cell"></span>
        <span data-cell="loss" class="call-stats-metric-cell"></span>
        <span data-cell="kbps" class="call-stats-bitrate-cell"></span>
      </summary><div class="call-stats-detail"></div>`;
      peer.view = view;
      const opened = view;
      opened.addEventListener("toggle", () => {
        const current = peers.get(id);
        if (opened.open && current) renderDetail(opened.querySelector<HTMLElement>(".call-stats-detail")!, current);
      });
      list.append(view);
    }
    const metrics = peer.metrics;
    const rawState = stateLabel(peer.source);
    const quality = metrics ? overallQuality(metrics) : "unknown";
    view.dataset.state = peer.source.connectionState ?? "";
    view.dataset.quality = quality;
    const cell = (name: string) => view!.querySelector<HTMLElement>(`[data-cell="${name}"]`)!;

    view.querySelector(".call-stats-name")!.textContent = peerName(call, peer.source);
    const stateEl = cell("state");
    stateEl.textContent = rawState;
    stateEl.dataset.tone = stateTone(rawState);

    const ping = metrics ? pingMs(metrics) : undefined;
    const pingEl = cell("ping");
    pingEl.replaceChildren();
    pingEl.dataset.tone = pingQuality(ping);
    pingEl.title = peer.source.server ? t("callStats.serverPing") : "";
    pingEl.append(mk("span", undefined, formatValue(ping, "ms")));
    if (ping !== undefined && peer.history.length >= 2) {
      const dir = trendDirection(peer.history.map((p) => p.ping), 3);
      pingEl.append(trendBadge(dir, true, `${t("callStats.ping")} ${trendGlyph(dir)}`));
    }

    const loss = metrics ? lossPct(metrics) : undefined;
    const lossEl = cell("loss");
    lossEl.textContent = metrics ? formatValue(loss, "%", 1) : "–";
    lossEl.dataset.tone = lossQuality(loss);

    const kbpsEl = cell("kbps");
    kbpsEl.replaceChildren();
    if (metrics) {
      const rx = mk("span", "call-stats-dir call-stats-dir-in", `↓ ${formatValue(totalKbps(metrics, "in"))}`);
      const tx = mk("span", "call-stats-dir call-stats-dir-out", `↑ ${formatValue(totalKbps(metrics, "out"))}`);
      kbpsEl.append(rx, tx);
    } else {
      kbpsEl.textContent = "–";
    }

    if (view.open) renderDetail(view.querySelector<HTMLElement>(".call-stats-detail")!, peer);
  }
}

function kpiCard(label: string, value: string, tone: QualityLevel, sub?: string, trend?: HTMLElement): HTMLElement {
  const card = mk("div", "call-stats-kpi");
  card.dataset.tone = tone;
  const head = mk("div", "call-stats-kpi-head");
  head.append(mk("span", "call-stats-kpi-label", label));
  if (trend) head.append(trend);
  const val = mk("div", "call-stats-kpi-value", value);
  card.append(head, val);
  if (sub) card.append(mk("div", "call-stats-kpi-sub", sub));
  return card;
}

function renderKpiStrip(metrics: PeerMetrics, history: Peer["history"], source: StatsSource): HTMLElement {
  const strip = mk("div", "call-stats-kpis");
  const isParticipant = source.tracks && !source.server;

  if (!isParticipant) {
    const ping = pingMs(metrics);
    const pDir = trendDirection(history.map((p) => p.ping), 3);
    strip.append(kpiCard(
      t(source.server ? "callStats.serverPing" : "callStats.ping"),
      formatValue(ping, "ms"),
      pingQuality(ping),
      metrics.connection.relay === undefined ? undefined : t(metrics.connection.relay ? "callStats.viaTurn" : "callStats.direct"),
      history.length >= 2 ? trendBadge(pDir, true, `${t("callStats.ping")} ${trendGlyph(pDir)}`) : undefined,
    ));
  }

  const loss = lossPct(metrics);
  const remoteLoss = metrics.audioOut.remoteLossPct ?? metrics.videoOut.remoteLossPct;
  strip.append(kpiCard(
    t("callStats.loss"),
    formatValue(loss, "%", 1),
    lossQuality(loss),
    remoteLoss !== undefined ? `↑ ${formatValue(remoteLoss, "%", 1)}` : undefined,
    history.length >= 2 ? trendBadge(trendDirection(history.map((p) => p.loss), 0.3), true, t("callStats.loss")) : undefined,
  ));

  const jitter = metrics.audioIn.jitterMs;
  strip.append(kpiCard(
    t("callStats.jitter"),
    formatValue(jitter, "ms"),
    jitterQuality(jitter),
    undefined,
    history.length >= 2 ? trendBadge(trendDirection(history.map((p) => p.jitter), 2), true, t("callStats.jitter")) : undefined,
  ));

  const rx = totalKbps(metrics, "in");
  const tx = totalKbps(metrics, "out");
  strip.append(kpiCard(
    t("callStats.throughput"),
    `↓ ${formatValue(rx)} · ↑ ${formatValue(tx)}`,
    rx !== undefined || tx !== undefined ? "good" : "unknown",
    "kbit/s",
  ));

  const mos = estimateMos(metrics);
  strip.append(kpiCard(
    "MOS",
    mos !== undefined ? mos.toFixed(1) : "–",
    mosQuality(mos),
    mosLabel(mos),
  ));

  return strip;
}

function renderRouteCard(metrics: PeerMetrics): HTMLElement {
  const { connection } = metrics;
  const card = mk("section", "call-stats-card call-stats-route-card");
  const head = mk("header", "call-stats-card-head");
  head.append(mk("h4", undefined, t("callStats.connection")));
  const pills = mk("div", "call-stats-pills");
  if (connection.relay !== undefined) {
    pills.append(badge(t(connection.relay ? "callStats.viaTurn" : "callStats.direct"), connection.relay ? "warn" : "good"));
  }
  if (connection.iceState) pills.append(badge(`ICE ${connection.iceState}`, stateTone(connection.iceState)));
  if (connection.dtlsState) pills.append(badge(`DTLS ${connection.dtlsState}`, stateTone(connection.dtlsState)));
  head.append(pills);
  card.append(head);

  const flow = mk("div", "call-stats-route-flow");
  const localLabel = [connection.localType, connection.relayProtocol ?? connection.protocol].filter(Boolean).join("/") || "–";
  const remoteLabel = connection.remoteType ?? "–";
  const node = (title: string, detail: string, tone: QualityLevel | "neutral" = "neutral") => {
    const elNode = mk("div", "call-stats-route-node");
    elNode.dataset.tone = tone;
    elNode.append(mk("strong", undefined, title), mk("span", undefined, detail));
    return elNode;
  };
  const arrow = (text: string, tone: QualityLevel | "neutral") => {
    const seg = mk("div", "call-stats-route-arrow");
    seg.dataset.tone = tone;
    seg.append(mk("span", undefined, text));
    return seg;
  };
  flow.append(
    node(t("callStats.routeLocal"), localLabel, "good"),
    arrow(connection.relay ? "⇄ TURN" : "⇄ P2P", connection.relay ? "warn" : "good"),
    node(t("callStats.routeRemote"), remoteLabel, "neutral"),
  );
  card.append(flow);

  const meta = mk("div", "call-stats-kv-grid");
  meta.append(kvRow(t("callStats.route"), formatRoute(connection)));
  meta.append(kvRow(t("callStats.outgoingBudget"), formatValue(connection.outgoingKbps, "kbit/s")));
  card.append(meta);
  return card;
}

function kvRow(label: string, value: string | HTMLElement): HTMLElement {
  const row = mk("div", "call-stats-kv");
  row.append(mk("dt", undefined, label));
  const dd = mk("dd");
  if (typeof value === "string") dd.textContent = value;
  else dd.append(value);
  row.append(dd);
  return row;
}

function levelMeter(label: string, level: number | undefined, direction: "in" | "out"): HTMLElement {
  const pct = audioLevelPct(level);
  const wrap = mk("div", "call-stats-meter");
  wrap.dataset.dir = direction;
  wrap.append(
    mk("span", "call-stats-meter-label", label),
    (() => {
      const track = mk("div", "call-stats-meter-track");
      const fill = mk("div", "call-stats-meter-fill");
      fill.style.width = `${pct}%`;
      track.append(fill);
      return track;
    })(),
    mk("span", "call-stats-meter-val", formatValue(level, "", 2)),
  );
  return wrap;
}

function renderAudioCard(metrics: PeerMetrics): HTMLElement {
  const { audioIn, audioOut } = metrics;
  const card = mk("section", "call-stats-card");
  const head = mk("header", "call-stats-card-head");
  head.append(mk("h4", undefined, t("callStats.audio")));
  const codec = audioIn.codec ?? audioOut.codec;
  if (codec) head.append(badge(codec.toUpperCase(), "neutral"));
  card.append(head);

  const meters = mk("div", "call-stats-meters");
  meters.append(levelMeter("↓ RX", audioIn.level, "in"), levelMeter("↑ TX", audioOut.level, "out"));
  card.append(meters);

  const grid = mk("dl", "call-stats-kv-grid");
  grid.append(
    kvRow(t("callStats.bitrateInOut"), `↓ ${formatValue(audioIn.kbps, "kbit/s")} / ↑ ${formatValue(audioOut.kbps, "kbit/s")}`),
    kvRow(t("callStats.packetsInOut"), `↓ ${formatValue(audioIn.packets)} / ↑ ${formatValue(audioOut.packets)}`),
    kvRow(t("callStats.lossInOut"), `↓ ${formatValue(audioIn.lossPct, "%", 1)} / ↑ ${formatValue(audioOut.remoteLossPct, "%", 1)}`),
    kvRow(t("callStats.jitter"), formatValue(audioIn.jitterMs, "ms")),
    kvRow(t("callStats.codec"), codec ? codec.toUpperCase() : "–"),
  );
  card.append(grid);
  return card;
}

function renderVideoCard(metrics: PeerMetrics): HTMLElement {
  const { videoIn, videoOut } = metrics;
  const card = mk("section", "call-stats-card");
  const head = mk("header", "call-stats-card-head");
  head.append(mk("h4", undefined, t("callStats.video")));
  const pills = mk("div", "call-stats-pills");
  const codec = videoIn.codec ?? videoOut.codec;
  if (codec) pills.append(badge(codec.toUpperCase(), "neutral"));
  if (videoOut.limitation) {
    const tone: QualityLevel = videoOut.limitation === "none" ? "good" : "warn";
    pills.append(badge(`${t("callStats.limitation")}: ${limitationLabel(videoOut.limitation)}`, tone));
  }
  head.append(pills);
  card.append(head);

  const grid = mk("dl", "call-stats-kv-grid");
  grid.append(
    kvRow(t("callStats.resolutionIn"), `↓ ${formatResolution(videoIn)}`),
    kvRow(t("callStats.resolutionOut"), `↑ ${formatResolution(videoOut)}`),
    kvRow(t("callStats.bitrateInOut"), `↓ ${formatValue(videoIn.kbps, "kbit/s")} / ↑ ${formatValue(videoOut.kbps, "kbit/s")}`),
    kvRow(t("callStats.lossInOut"), `↓ ${formatValue(videoIn.lossPct, "%", 1)} / ↑ ${formatValue(videoOut.remoteLossPct, "%", 1)}`),
    kvRow(t("callStats.keyframesNackPli"), `${formatValue(videoIn.keyframes ?? videoOut.keyframes)} · ${formatValue(videoIn.nacks ?? videoOut.nacks)} · ${formatValue(videoIn.plis ?? videoOut.plis)}`),
    kvRow(t("callStats.codec"), codec ? codec.toUpperCase() : "–"),
  );
  card.append(grid);
  return card;
}

function renderMediaCards(metrics: PeerMetrics): HTMLElement[] {
  if (!metrics.media) return [];
  return metrics.media.map(({ source, input, output }) => {
    const stream = output.present ? output : input;
    const isOut = output.present;
    const card = mk("section", "call-stats-card");
    const head = mk("header", "call-stats-card-head");
    head.append(mk("h4", undefined, t(`callStats.media.${source}`)));
    const pills = mk("div", "call-stats-pills");
    pills.append(badge(t(stream.present ? "callStats.trackPresent" : "callStats.trackMissing"), stream.present ? "good" : "unknown"));
    if (stream.present && stream.codec) pills.append(badge(stream.codec.toUpperCase(), "neutral"));
    if (stream.present) pills.append(badge(isOut ? "↑ TX" : "↓ RX", "neutral"));
    head.append(pills);
    card.append(head);
    if (stream.present) {
      const isAudio = source === "microphone" || source === "screen_share_audio";
      if (isAudio) card.append(levelMeter(isOut ? "↑ TX" : "↓ RX", stream.level, isOut ? "out" : "in"));
      const grid = mk("dl", "call-stats-kv-grid");
      grid.append(
        kvRow(t("callStats.bitrate"), formatValue(stream.kbps, "kbit/s")),
        kvRow(t("callStats.loss"), formatValue(isOut ? stream.remoteLossPct : stream.lossPct, "%", 1)),
      );
      if (!isAudio) grid.append(kvRow(t(isOut ? "callStats.resolutionOut" : "callStats.resolutionIn"), formatResolution(stream)));
      card.append(grid);
    }
    return card;
  });
}

function renderDetail(target: HTMLElement, peer: Peer) {
  if (!peer.metrics) {
    target.replaceChildren(mk("p", "setting-hint", t("callStats.noData")));
    return;
  }
  const nodes: Node[] = [
    renderKpiStrip(peer.metrics, peer.history, peer.source),
    sparklines(peer.history, peer.source),
  ];
  const cards = mk("div", "call-stats-cards");
  if (peer.source.tracks && !peer.source.server) {
    cards.append(...renderMediaCards(peer.metrics));
  } else {
    cards.append(renderRouteCard(peer.metrics));
    if (peer.metrics.media) cards.append(...renderMediaCards(peer.metrics));
    else if (peer.source.server !== "download") {
      cards.append(renderAudioCard(peer.metrics));
      if (peer.metrics.videoIn.present || peer.metrics.videoOut.present) cards.append(renderVideoCard(peer.metrics));
    }
  }
  nodes.push(cards);
  target.replaceChildren(...nodes);
}

function buildPolyline(values: readonly (number | undefined)[], scale: number, h = 36, pad = 3): {
  line: string; area: string; lastX?: number; lastY?: number;
} {
  const stepX = (index: number) => (index + historyLength - values.length) / (historyLength - 1) * 100;
  const coords: [number, number][] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined || !Number.isFinite(v)) continue;
    const x = stepX(i);
    const y = h - pad - Math.max(0, Math.min(1, v / scale)) * (h - pad * 2);
    coords.push([x, y]);
  }
  if (!coords.length) return { line: "", area: "" };
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const firstX = coords[0][0].toFixed(1);
  const last = coords[coords.length - 1];
  const area = `M${firstX},${h} L${coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" L")} L${last[0].toFixed(1)},${h} Z`;
  return { line, area, lastX: last[0], lastY: last[1] };
}

function sparkCard(
  id: string,
  title: string,
  unit: string,
  digits: number,
  values: readonly (number | undefined)[],
  tone: QualityLevel | "accent" | "tx",
  secondary?: readonly (number | undefined)[],
  legend?: [string, string],
): HTMLElement {
  const stats = seriesStats(values);
  const secondaryMax = secondary ? seriesStats(secondary).max ?? 0 : 0;
  const observedMax = Math.max(stats.max ?? 0, secondaryMax);
  const scale = Math.max(unit === "%" ? 5 : 1, observedMax * 1.15);
  const gradId = `cs-g-${safeSvgId(id)}`;
  const primary = buildPolyline(values, scale);
  const extra = secondary ? buildPolyline(secondary, scale) : undefined;
  const dir = trendDirection(values, unit === "%" ? 0.3 : unit === "ms" ? 2 : 5);

  const figure = mk("figure", "call-stats-trend");
  figure.dataset.series = id.split("-").pop() ?? "";
  figure.dataset.tone = tone;

  const head = mk("div", "call-stats-trend-head");
  head.append(mk("span", "call-stats-trend-title", title));
  const latestWrap = mk("span", "call-stats-trend-latest");
  latestWrap.textContent = formatValue(stats.latest, unit, digits);
  if (values.length >= 2) latestWrap.append(" ", mk("span", "call-stats-trend-arrow", trendGlyph(dir)));
  head.append(latestWrap);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 100 36");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const titleEl = document.createElementNS("http://www.w3.org/2000/svg", "title");
  titleEl.textContent = `${title}: ${formatValue(stats.latest, unit, digits)} (min ${formatValue(stats.min, unit, digits)} · avg ${formatValue(stats.avg, unit, digits)} · max ${formatValue(stats.max, unit, digits)})`;
  svg.append(titleEl);
  svg.insertAdjacentHTML("beforeend", `
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="currentColor" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="currentColor" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    <line class="call-stats-gridline" x1="0" y1="9" x2="100" y2="9"/>
    <line class="call-stats-gridline" x1="0" y1="18" x2="100" y2="18"/>
    <line class="call-stats-gridline" x1="0" y1="27" x2="100" y2="27"/>
    ${primary.area ? `<path class="call-stats-area" d="${primary.area}" fill="url(#${gradId})"/>` : ""}
    ${primary.line ? `<polyline class="call-stats-line" points="${primary.line}"/>` : ""}
    ${extra?.line ? `<polyline class="call-stats-line call-stats-line-tx" points="${extra.line}"/>` : ""}
    ${primary.lastX !== undefined ? `<circle class="call-stats-enddot" cx="${primary.lastX.toFixed(1)}" cy="${primary.lastY!.toFixed(1)}" r="2.2"/>` : ""}
  `);

  const footer = mk("figcaption", "call-stats-trend-foot");
  if (legend) {
    footer.append(
      mk("span", "call-stats-legend-in", legend[0]),
      mk("span", "call-stats-legend-out", legend[1]),
      mk("span", "call-stats-trend-range", `max ${formatValue(observedMax || undefined, unit, digits)}`),
    );
  } else {
    footer.append(
      mk("span", undefined, `min ${formatValue(stats.min, "", digits)}`),
      mk("span", undefined, `Ø ${formatValue(stats.avg, "", digits)}`),
      mk("span", undefined, `max ${formatValue(stats.max, unit, digits)}`),
    );
  }

  figure.append(head, svg, footer);
  return figure;
}

/** The last minute of ping, loss, throughput (↓/↑) and jitter as shaded sparklines. */
function sparklines(history: Peer["history"], source: StatsSource): HTMLElement {
  const wrap = mk("div", "call-stats-trends");
  const isParticipant = source.tracks && !source.server;
  const keyBase = safeSvgId(source.id);

  if (!isParticipant) {
    const pingVals = history.map((p) => p.ping);
    wrap.append(sparkCard(`${keyBase}-ping`, t(source.server ? "callStats.serverPing" : "callStats.ping"), "ms", 0,
      pingVals, pingQuality(pingVals[pingVals.length - 1])));
  }

  const lossVals = history.map((p) => p.loss);
  wrap.append(sparkCard(`${keyBase}-loss`, t("callStats.loss"), "%", 1,
    lossVals, lossQuality(lossVals[lossVals.length - 1])));

  wrap.append(sparkCard(
    `${keyBase}-kbps`,
    t("callStats.throughput"),
    "kbit/s",
    0,
    history.map((p) => p.kbpsIn),
    "accent",
    history.map((p) => p.kbpsOut),
    ["↓ RX", "↑ TX"],
  ));

  const jitterVals = history.map((p) => p.jitter);
  wrap.append(sparkCard(`${keyBase}-jitter`, t("callStats.jitter"), "ms", 0,
    jitterVals, jitterQuality(jitterVals[jitterVals.length - 1])));

  return wrap;
}

async function copyReport() {
  const call = deps?.call();
  if (!deps || !call) return;
  const status = el("call-stats-copied");
  const switches = [
    call.mutedAudio && t("callStats.switchMuted"),
    call.kind === "video" && call.mutedVideo && t("callStats.switchCameraOff"),
    call.screenSharing && t("callStats.switchScreen"),
    call.remoteScreenSharing && t("callStats.switchRemoteScreen"),
    call.transcribedBy?.length && t("callStats.switchTranscript"),
  ].filter((item): item is string => Boolean(item));
  const mode = call.rtc ? t("callStats.modeRtc", { count: call.participants.length })
    : call.group ? t("callStats.modeGroup", { count: call.participants.length }) : t("callStats.modeDirect");
  const text = buildStatsReport({
    at: new Date(),
    app: await deps.appInfo().catch(() => undefined),
    mode: `${mode} · ${call.kind}`,
    duration: document.getElementById("call-duration")?.textContent ?? undefined,
    phase: call.phase,
    switches,
    peers: [...peers.values()].map((peer) => ({
      name: peerName(call, peer.source), connectionState: peer.source.connectionState, metrics: peer.metrics,
    })),
    includeAddresses: el<HTMLInputElement>("call-stats-addresses").checked,
  });
  try {
    await deps.copy(text);
    status.textContent = t("callStats.copied");
  } catch {
    status.textContent = t("callStats.copyFailed");
  }
}
