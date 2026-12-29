import type { Conversation, Message, StatsStreamBatch, StatsStreamEvent } from "./connector";
import { formatDateTime, t, tDynamic, tp } from "./i18n";
import { analyseRoom, StatsAccumulator, type PersonStats, type Ranked, type RoomStats } from "./room-stats";
import { icon } from "./workspace";

/** The statistics page of one conversation. */

export type StatisticsSource = {
  conversation(): Conversation | undefined;
  loadOlder(): Promise<void>;
  streamHistory?(options: {
    signal: AbortSignal;
    since?: number;
    pageSize?: number;
    onBatch: (batch: StatsStreamBatch) => Promise<void> | void;
  }): Promise<{ complete: boolean; totalScanned: number }>;
  name(sender: string, message?: Message): string;
  jump(messageId: string): void;
  closed(): void;
};

export function renderStatisticsTemplate(): string {
  return `<dialog id="room-stats" aria-labelledby="room-stats-title">
    <header class="dialog-head">
      <h2 id="room-stats-title"></h2>
      <form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form>
    </header>
    <div class="stats-toolbar">
      <label><span data-i18n="stats.range">${t("stats.range")}</span>
        <select id="stats-range">
          <option value="0" data-i18n="stats.rangeAll">${t("stats.rangeAll")}</option>
          <option value="7" data-i18n="stats.rangeWeek">${t("stats.rangeWeek")}</option>
          <option value="30" data-i18n="stats.rangeMonth">${t("stats.rangeMonth")}</option>
          <option value="365" data-i18n="stats.rangeYear">${t("stats.rangeYear")}</option>
        </select></label>
      <button id="stats-load" type="button" class="primary"></button>
      <p id="stats-coverage" role="status"></p>
    </div>
    <div id="stats-body"></div>
  </dialog>`;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

const number = (value: number) => new Intl.NumberFormat(document.documentElement.lang || undefined, { maximumFractionDigits: 1 }).format(value);

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 90) return t("stats.seconds", { count: seconds });
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return t("stats.minutes", { count: minutes });
  const hours = Math.round(minutes / 60);
  return hours < 48 ? t("stats.hours", { count: hours }) : t("stats.days", { count: Math.round(hours / 24) });
}

const day = (timestamp: number) => formatDateTime(timestamp, { day: "numeric", month: "short", year: "numeric" });
/** 1 January 2024 was a Monday. */
const weekdayName = (index: number, width: "short" | "long" = "short") => formatDateTime(new Date(2024, 0, 1 + index).getTime(), { weekday: width });

function section(title: string, ...content: Node[]) {
  const box = node("section", "stats-section");
  box.append(node("h3", "", title), ...content);
  return box;
}

function tiles(entries: [string, string, string?][]) {
  const grid = node("div", "stats-tiles");
  for (const [label, value, detail] of entries) {
    const tile = node("div", "stats-tile");
    tile.append(node("strong", "", value), node("span", "", label));
    if (detail) tile.append(node("small", "", detail));
    grid.append(tile);
  }
  return grid;
}

/** Sizes are set through the style object: the content security policy refuses style attributes. */
function columns(values: number[], labels: string[], titles: string[]) {
  const chart = node("div", "stats-columns");
  const peak = Math.max(1, ...values);
  values.forEach((value, index) => {
    const column = node("div", "stats-column");
    column.title = `${titles[index]}: ${number(value)}`;
    const track = node("span", "stats-track");
    const bar = node("i");
    bar.style.height = `${(value / peak) * 100}%`;
    if (value === peak) bar.classList.add("peak");
    track.append(bar);
    column.append(track, node("small", "", labels[index]));
    chart.append(column);
  });
  return chart;
}

function bars(entries: { label: string; value: number; text?: string }[]) {
  const list = node("ol", "stats-bars");
  const peak = Math.max(1, ...entries.map((entry) => entry.value));
  for (const entry of entries) {
    const row = node("li");
    const bar = node("i");
    bar.style.width = `${(entry.value / peak) * 100}%`;
    const track = node("span", "stats-meter");
    track.append(bar);
    row.append(node("span", "stats-label", entry.label), track, node("span", "stats-value", entry.text ?? number(entry.value)));
    list.append(row);
  }
  return list;
}

function heatmap(heat: number[][]) {
  const table = node("table", "stats-heat");
  const peak = Math.max(1, ...heat.flat());
  const head = table.insertRow();
  head.append(node("th"));
  for (let hour = 0; hour < 24; hour++) head.append(node("th", "", hour % 3 ? "" : String(hour)));
  heat.forEach((row, weekday) => {
    const line = table.insertRow();
    line.append(node("th", "", weekdayName(weekday)));
    row.forEach((value, hour) => {
      const cell = line.insertCell();
      cell.title = `${weekdayName(weekday, "long")}, ${t("stats.hourOfDay", { hour })}: ${number(value)}`;
      cell.style.setProperty("--heat", value ? String(0.15 + 0.85 * (value / peak)) : "0");
    });
  });
  return table;
}

function chips(entries: Ranked[]) {
  const list = node("ul", "stats-chips");
  for (const entry of entries) {
    const item = node("li");
    item.append(node("span", "", entry.key), node("small", "", number(entry.count)));
    list.append(item);
  }
  return list;
}

type Column = [key: string, value: (person: PersonStats) => number | undefined, show?: (value: number) => string];

const columnsPerPerson: Column[] = [
  ["messages", (p) => p.messages], ["started", (p) => p.started], ["words", (p) => p.words],
  ["average", (p) => p.messages ? p.words / p.messages : 0], ["images", (p) => p.images], ["videos", (p) => p.videos],
  ["voice", (p) => p.voice], ["voiceTime", (p) => p.voiceMs, duration], ["audio", (p) => p.audio], ["files", (p) => p.files],
  ["links", (p) => p.links], ["replies", (p) => p.replies], ["threads", (p) => p.threads], ["questions", (p) => p.questions],
  ["emojis", (p) => p.emojis], ["reactionsGiven", (p) => p.reactionsGiven], ["reactionsReceived", (p) => p.reactionsReceived],
  ["answer", (p) => p.answerMs, duration], ["night", (p) => p.nightOwl], ["edited", (p) => p.edited],
  ["locations", (p) => p.locations], ["polls", (p) => p.polls + p.checklists], ["longest", (p) => p.longest],
];

/** Who leads in what; a fastest answer is the smallest value. */
const awards: [key: string, value: (person: PersonStats) => number | undefined, lowest?: boolean][] = [
  ["messages", (p) => p.messages], ["started", (p) => p.started], ["images", (p) => p.images], ["links", (p) => p.links],
  ["videos", (p) => p.videos], ["voice", (p) => p.voice], ["files", (p) => p.files], ["questions", (p) => p.questions],
  ["emojis", (p) => p.emojis], ["reactionsGiven", (p) => p.reactionsGiven], ["reactionsReceived", (p) => p.reactionsReceived],
  ["night", (p) => p.nightOwl], ["wordy", (p) => p.messages >= 3 ? p.words / p.messages : 0], ["fastest", (p) => p.answerMs, true],
];

function peopleTable(stats: RoomStats, name: (id: string) => string) {
  const wrapper = node("div", "stats-table");
  const table = node("table");
  const head = table.createTHead().insertRow();
  head.append(node("th", "", t("stats.person")));
  const body = table.createTBody();
  let sorted = 0;
  const fill = () => {
    const value = columnsPerPerson[sorted][1];
    body.replaceChildren(...[...stats.people].sort((a, b) => (value(b) ?? -1) - (value(a) ?? -1)).map((person) => {
      const row = node("tr");
      row.dataset.person = person.id;
      row.append(node("th", "", name(person.id)));
      for (const [key, read, show] of columnsPerPerson) {
        const found = read(person);
        const cell = node("td", "", found === undefined ? "–" : (show ?? number)(found));
        cell.dataset.column = key;
        row.append(cell);
      }
      return row;
    }));
    head.querySelectorAll("button").forEach((button, index) => button.setAttribute("aria-pressed", String(index === sorted)));
  };
  columnsPerPerson.forEach(([key], index) => {
    const cell = node("th");
    const button = node("button", "", tDynamic(`stats.column.${key}`));
    button.type = "button";
    button.onclick = () => { sorted = index; fill(); };
    cell.append(button);
    head.append(cell);
  });
  fill();
  wrapper.append(table);
  return wrapper;
}

function page(stats: RoomStats, source: StatisticsSource, name: (id: string) => string, close: () => void): Node[] {
  const { total } = stats;
  if (!total.messages) return [node("p", "stats-empty", t("stats.empty"))];
  const span = Math.max(1, Math.round((new Date(stats.last!).setHours(0, 0, 0, 0) - new Date(stats.first!).setHours(0, 0, 0, 0)) / 86_400_000) + 1);
  const peak = (values: number[]) => values.indexOf(Math.max(...values));
  const overview = tiles([
    [t("stats.column.messages"), number(total.messages), t("stats.perDay", { count: number(total.messages / stats.activeDays) })],
    [t("stats.people"), number(stats.people.filter((person) => person.messages).length)],
    [t("stats.activeDays"), number(stats.activeDays), t("stats.ofDays", { count: number(span) })],
    [t("stats.column.words"), number(total.words), t("stats.perMessage", { count: number(total.words / total.messages) })],
    [t("stats.column.images"), number(total.images)],
    [t("stats.column.videos"), number(total.videos)],
    [t("stats.column.voice"), number(total.voice), total.voiceMs ? duration(total.voiceMs) : undefined],
    [t("stats.column.files"), number(total.files + total.audio), total.bytes ? t("stats.megabytes", { count: number(total.bytes / 1048576) }) : undefined],
    [t("stats.column.links"), number(total.links)],
    [t("stats.column.reactionsReceived"), number(total.reactionsReceived)],
    [t("stats.column.emojis"), number(total.emojis)],
    [t("stats.conversations"), number(total.started)],
  ]);
  const records: [string, string, string?][] = [
    [t("stats.busiestWeekday"), weekdayName(peak(stats.weekdays), "long")],
    [t("stats.busiestHour"), t("stats.hourOfDay", { hour: peak(stats.hours) })],
  ];
  if (stats.busiestDay) records.push([t("stats.busiestDay"), day(stats.busiestDay.day), tp("stats.messageCount", stats.busiestDay.count)]);
  if (stats.streak) records.push([t("stats.streak"), tp("stats.dayCount", stats.streak.days), `${day(stats.streak.from)} – ${day(stats.streak.to)}`]);
  if (stats.silence) records.push([t("stats.silence"), duration(stats.silence.ms), `${day(stats.silence.from)} – ${day(stats.silence.to)}`]);

  const leaders: [string, string, string?][] = [];
  for (const [key, read, lowest] of awards) {
    const ranked = stats.people.filter((person) => (read(person) ?? 0) > 0)
      .sort((a, b) => lowest ? read(a)! - read(b)! : read(b)! - read(a)!);
    if (!ranked.length) continue;
    const value = read(ranked[0])!;
    leaders.push([tDynamic(`stats.award.${key}`), name(ranked[0].id), lowest ? duration(value) : number(value)]);
  }

  const result: Node[] = [
    section(t("stats.overview"), overview),
    section(t("stats.share"), bars(stats.people.filter((person) => person.messages).map((person) => ({
      label: name(person.id), value: person.messages,
      text: `${number(person.messages)} · ${number((person.messages / total.messages) * 100)} %`,
    })))),
    section(t("stats.leaders"), tiles(leaders)),
    section(t("stats.perPerson"), peopleTable(stats, name), node("p", "setting-hint", t("stats.startedHint"))),
    section(t("stats.weekdays"), columns(stats.weekdays, stats.weekdays.map((_, i) => weekdayName(i)), stats.weekdays.map((_, i) => weekdayName(i, "long")))),
    section(t("stats.hoursTitle"), columns(stats.hours, stats.hours.map((_, hour) => hour % 3 ? "" : String(hour)), stats.hours.map((_, hour) => t("stats.hourOfDay", { hour })))),
    section(t("stats.heat"), heatmap(stats.heat)),
  ];
  const monthName = (key: string) => formatDateTime(new Date(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1).getTime(), { month: "short", year: "2-digit" });
  const months = stats.months.slice(-36);
  const every = Math.ceil(months.length / 12);
  result.push(section(t("stats.months"), columns(months.map((m) => m.count), months.map((m, i) => i % every ? "" : monthName(m.key)), months.map((m) => monthName(m.key)))));
  result.push(section(t("stats.records"), tiles(records)));
  if (stats.words.length) result.push(section(t("stats.topWords"), chips(stats.words)));
  if (stats.emojiRanking.length) result.push(section(t("stats.topEmojis"), chips(stats.emojiRanking)));
  if (stats.reactionRanking.length) result.push(section(t("stats.topReactions"), chips(stats.reactionRanking)));
  if (stats.domains.length) result.push(section(t("stats.topDomains"), bars(stats.domains.map((item) => ({ label: item.key, value: item.count })))));
  if (stats.popular.length) {
    const list = node("ul", "stats-popular");
    for (const item of stats.popular) {
      const button = node("button");
      button.type = "button";
      button.append(node("strong", "", name(item.sender)), node("span", "", item.excerpt), node("small", "", tp("stats.reactionCount", item.reactions)));
      button.onclick = () => { close(); source.jump(item.id); };
      const row = node("li");
      row.append(button);
      list.append(row);
    }
    result.push(section(t("stats.popular"), list));
  }
  return result;
}

export function openStatistics(dialog: HTMLDialogElement, source: StatisticsSource) {
  const find = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const range = find<HTMLSelectElement>("#stats-range");
  const load = find<HTMLButtonElement>("#stats-load");
  const coverage = find("#stats-coverage");
  const body = find("#stats-body");
  let loading = false;
  let failed = false;
  let streamAbort: AbortController | undefined;
  let worker: Worker | undefined;
  let streamedStats: { stats: RoomStats; total: number; oldest: number; complete: boolean } | undefined;

  let abortPendingSnapshots: (() => void) | undefined;

  const stopWorker = () => {
    streamAbort?.abort();
    streamAbort = undefined;
    abortPendingSnapshots?.();
    abortPendingSnapshots = undefined;
    worker?.terminate();
    worker = undefined;
  };

  const renderStats = (stats: RoomStats, count: number, oldest: number, complete: boolean, canLoadMore: boolean, roomName: string, name: (id: string) => string) => {
    find("#room-stats-title").textContent = t("stats.title", { room: roomName });
    coverage.textContent = [
      failed ? t("chat.loadOlderFailed") : "",
      !count ? "" : !complete && canLoadMore
        ? t("stats.partial", { count: number(count), date: day(oldest) })
        : t("stats.complete", { count: number(count), date: day(oldest) }),
      stats.undecrypted ? tp("stats.undecrypted", stats.undecrypted) : "",
    ].filter(Boolean).join(" · ");
    load.hidden = complete || !canLoadMore;
    load.textContent = loading ? t("stats.stop") : t("stats.loadAll");
    body.replaceChildren(...page(stats, source, name, () => dialog.close()));
  };

  const draw = () => {
    const room = source.conversation();
    if (!room) { dialog.close(); return; }
    const memberNames = new Map(room.members?.map((member) => [member.userId, member.displayName]));
    if (streamedStats) {
      const name = (id: string) => memberNames.get(id) || source.name(id);
      renderStats(
        streamedStats.stats,
        streamedStats.total,
        streamedStats.oldest,
        streamedStats.complete,
        room.canLoadOlder,
        room.name,
        name,
      );
      return;
    }
    const messages = [...room.messages, ...room.threadReplies ?? []];
    const bySender = new Map(messages.map((message) => [message.sender, message]));
    const name = (id: string) => memberNames.get(id) || source.name(id, bySender.get(id));
    const since = Number(range.value) ? Date.now() - Number(range.value) * 86_400_000 : undefined;
    const stats = analyseRoom(messages, { since, complete: !room.canLoadOlder });
    const oldest = messages.reduce((least, message) => Math.min(least, message.timestamp), Infinity);
    renderStats(stats, messages.length, oldest, !room.canLoadOlder, room.canLoadOlder, room.name, name);
  };

  load.onclick = async () => {
    if (loading) {
      loading = false;
      streamAbort?.abort();
      draw();
      return;
    }
    loading = true;
    failed = false;
    streamedStats = undefined;
    draw();

    const room = source.conversation();
    if (!room) { loading = false; return; }
    const since = Number(range.value) ? Date.now() - Number(range.value) * 86_400_000 : undefined;

    if (source.streamHistory) {
      stopWorker();
      streamAbort = new AbortController();
      const useWorker = typeof Worker !== "undefined";
      let fallbackAcc: StatsAccumulator | undefined;
      let snapshotSeq = 0;
      const pendingSnapshots = new Map<number, { resolve: (stats: RoomStats) => void; reject: (err: unknown) => void }>();
      const rejectPending = () => {
        for (const entry of pendingSnapshots.values()) entry.reject(new Error("Stats worker stopped"));
        pendingSnapshots.clear();
      };
      abortPendingSnapshots = rejectPending;

      if (useWorker) {
        worker = new Worker(new URL("./room-stats-worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = (ev: MessageEvent<{ type: "snapshot"; id: number; stats: RoomStats }>) => {
          if (ev.data.type === "snapshot") {
            const entry = pendingSnapshots.get(ev.data.id);
            if (entry) {
              pendingSnapshots.delete(ev.data.id);
              entry.resolve(ev.data.stats);
            }
          }
        };
        worker.onerror = () => {
          failed = true;
          loading = false;
          stopWorker();
          if (dialog.open) draw();
        };
        worker.postMessage({ type: "init", since });
      } else {
        fallbackAcc = new StatsAccumulator({ since });
      }

      const requestSnapshot = (complete: boolean): Promise<RoomStats> => {
        if (!worker) return Promise.resolve(fallbackAcc!.snapshot({ complete }));
        const id = ++snapshotSeq;
        return new Promise((resolve, reject) => {
          pendingSnapshots.set(id, { resolve, reject });
          worker!.postMessage({ type: "snapshot", id, complete });
        });
      };

      let totalCount = 0;
      let oldestSeen = Infinity;
      let lastProgressUi = 0;
      let lastSnapshotCount = 0;

      const abort = streamAbort;
      try {
        const result = await source.streamHistory({
          signal: abort.signal,
          since,
          pageSize: 250,
          onBatch: async (batch) => {
            if (batch.oldestTimestamp < oldestSeen) oldestSeen = batch.oldestTimestamp;
            totalCount += batch.events.length;
            if (worker) worker.postMessage({ type: "batch", events: batch.events });
            else fallbackAcc!.addBatch(batch.events);

            const now = performance.now();
            if (now - lastProgressUi > 120) {
              lastProgressUi = now;
              coverage.textContent = t("stats.loading", { count: number(totalCount) });
            }
            if (totalCount - lastSnapshotCount >= 5_000 && dialog.open) {
              lastSnapshotCount = totalCount;
              const snap = await requestSnapshot(false);
              if (dialog.open && streamAbort === abort) {
                streamedStats = { stats: snap, total: totalCount, oldest: oldestSeen, complete: false };
                draw();
              }
            }
          },
        });
        if (dialog.open && streamAbort === abort) {
          const finalStats = await requestSnapshot(result.complete);
          if (dialog.open && streamAbort === abort) {
            streamedStats = {
              stats: finalStats,
              total: finalStats.total.messages + finalStats.undecrypted,
              oldest: finalStats.first ?? oldestSeen,
              complete: result.complete,
            };
          }
        }
      } catch {
        if (!abort.signal.aborted) failed = true;
      } finally {
        if (streamAbort === abort) {
          loading = false;
          stopWorker();
          if (dialog.open) draw();
        }
      }
      return;
    }

    // Fallback for test/legacy connectors without streamHistory.
    let round = 0;
    try {
      while (loading && dialog.open) {
        const current = source.conversation();
        if (!current?.canLoadOlder) break;
        await source.loadOlder();
        if (++round % 5 === 0) draw();
        else {
          const updated = source.conversation();
          if (updated) coverage.textContent = t("stats.loading", { count: number(updated.messages.length + (updated.threadReplies?.length ?? 0)) });
        }
      }
    } catch {
      failed = true;
    } finally {
      loading = false;
      if (dialog.open) draw();
    }
  };
  range.value = "0";
  range.onchange = () => {
    streamedStats = undefined;
    draw();
  };
  dialog.onclose = () => {
    loading = false;
    streamedStats = undefined;
    stopWorker();
    body.replaceChildren();
    source.closed();
  };
  dialog.showModal();
  draw();
}
