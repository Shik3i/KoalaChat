// F-52 "Stats for Nerds": a flap under the call header with ping, loss, jitter, bitrate, codec and ICE route
// per connection. `getStats()` runs about once a second, and only while the flap is open.
import type { ActiveCallState } from "./connector";
import {
  buildStatsReport, formatValue, lossPct, pingMs, statsLines, summarizeStats, totalKbps,
  type PeerMetrics, type StatEntry, type StatsSource,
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
type Peer = {
  source: StatsSource;
  previous?: StatEntry[];
  metrics?: PeerMetrics;
  history: { ping?: number; loss?: number; kbps?: number }[];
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
  if (section.hidden) stopTimer();
  else if (!timer) timer = setInterval(() => void poll(), pollMs);
  section.dataset.polls = String(polls);
}

async function poll() {
  const call = deps?.call();
  if (!open || !call || polling) return;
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
      peer.history.push({ ping: pingMs(peer.metrics), loss: lossPct(peer.metrics), kbps: totalKbps(peer.metrics, "in") });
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
      view.innerHTML = `<summary><span class="call-stats-name"></span><span data-cell="state"></span><span data-cell="ping"></span><span data-cell="loss"></span><span data-cell="kbps"></span></summary><div class="call-stats-detail"></div>`;
      peer.view = view;
      const opened = view;
      opened.addEventListener("toggle", () => {
        const current = peers.get(id);
        if (opened.open && current) renderDetail(opened.querySelector<HTMLElement>(".call-stats-detail")!, current);
      });
      list.append(view);
    }
    const metrics = peer.metrics;
    const cell = (name: string) => view!.querySelector<HTMLElement>(`[data-cell="${name}"]`)!;
    view.querySelector(".call-stats-name")!.textContent = peerName(call, peer.source);
    cell("state").textContent = stateLabel(peer.source);
    view.dataset.state = peer.source.connectionState ?? "";
    cell("ping").textContent = metrics ? formatValue(pingMs(metrics), "ms") : "–";
    cell("ping").title = peer.source.server ? t("callStats.serverPing") : "";
    cell("loss").textContent = metrics ? formatValue(lossPct(metrics), "%", 1) : "–";
    cell("kbps").textContent = metrics
      ? `↓ ${formatValue(totalKbps(metrics, "in"))} · ↑ ${formatValue(totalKbps(metrics, "out"))}` : "–";
    if (view.open) renderDetail(view.querySelector<HTMLElement>(".call-stats-detail")!, peer);
  }
}

function renderDetail(target: HTMLElement, peer: Peer) {
  const nodes: Node[] = [];
  if (!peer.metrics) {
    const empty = document.createElement("p");
    empty.className = "setting-hint";
    empty.textContent = t("callStats.noData");
    target.replaceChildren(empty);
    return;
  }
  nodes.push(sparklines(peer.history, peer.source));
  for (const { section, lines } of statsLines(peer.metrics)) {
    const group = document.createElement("dl");
    group.className = "call-stats-group";
    const title = document.createElement("h4");
    title.textContent = section;
    nodes.push(title);
    for (const { label, value } of lines) {
      const term = document.createElement("dt");
      term.textContent = label;
      const data = document.createElement("dd");
      data.textContent = value;
      group.append(term, data);
    }
    nodes.push(group);
  }
  target.replaceChildren(...nodes);
}

/** The last minute of ping, loss and incoming bitrate as small lines; no animation. */
function sparklines(history: Peer["history"], source: StatsSource): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "call-stats-trends";
  const series: (readonly [keyof Peer["history"][number], string])[] = [
    ...(source.tracks && !source.server ? [] : [["ping", t(source.server ? "callStats.serverPing" : "callStats.ping")] as const]),
    ["loss", t("callStats.loss")], ["kbps", t("callStats.bitrateIn")],
  ];
  for (const [key, label] of series) {
    const values = history.map((point) => point[key]);
    const known = values.filter((value): value is number => value !== undefined);
    const observedMax = known.length ? Math.max(...known) : undefined;
    const scale = Math.max(1, observedMax ?? 0);
    const points = values.map((value, index) => value === undefined ? undefined
      : `${(index + historyLength - values.length) / (historyLength - 1) * 100},${28 - value / scale * 26}`)
      .filter(Boolean).join(" ");
    const figure = document.createElement("figure");
    figure.className = "call-stats-trend";
    figure.dataset.series = key;
    figure.innerHTML = `<svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}"/></svg><figcaption></figcaption>`;
    figure.querySelector("figcaption")!.textContent = `${label} · max ${formatValue(observedMax)}`;
    wrap.append(figure);
  }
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
