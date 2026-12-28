import type { TranscriptEntry } from "./call-transcript-doc";
import { t } from "./i18n";

/** Call-local document view. The session publishes entries only after the Markdown write succeeds. */
export function bindLiveTranscript(signal: AbortSignal) {
  const panel = document.querySelector<HTMLDetailsElement>("#call-transcript-live");
  if (!panel) return undefined;
  const status = panel.querySelector<HTMLElement>("#call-transcript-live-status")!;
  const scroll = panel.querySelector<HTMLElement>("#call-transcript-scroll")!;
  const list = scroll.querySelector<HTMLOListElement>("ol")!;
  const jump = panel.querySelector<HTMLButtonElement>("#call-transcript-jump")!;
  const nearEnd = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 24;
  const syncJump = () => { jump.hidden = nearEnd(); };
  const follow = () => { scroll.scrollTop = scroll.scrollHeight; syncJump(); };
  scroll.addEventListener("scroll", syncJump, { signal, passive: true });
  panel.addEventListener("toggle", () => { if (panel.open) follow(); }, { signal });
  jump.addEventListener("click", follow, { signal });

  const rows: { at: number; node: HTMLLIElement }[] = [];
  const known = new Set<string>();
  const clear = () => {
    rows.length = 0;
    known.clear();
    list.replaceChildren();
    panel.open = false;
    panel.hidden = true;
    status.textContent = "";
  };
  signal.addEventListener("abort", clear, { once: true });
  return {
    clear,
    open() { panel.hidden = false; panel.open = true; },
    render(visible: boolean, text: string) {
      panel.hidden = !visible;
      if (status.textContent !== text) status.textContent = text;
    },
    append(entries: TranscriptEntry[], start: number) {
      const following = nearEnd();
      for (const entry of entries) {
        const key = JSON.stringify([entry.at, "marker" in entry ? null : entry.speaker, "marker" in entry ? null : entry.text]);
        if (known.has(key)) continue;
        known.add(key);
        const row = document.createElement("li");
        const when = document.createElement("time");
        when.dateTime = new Date(entry.at).toISOString();
        const seconds = Math.max(0, Math.floor((entry.at - start) / 1000));
        when.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
        const speech = document.createElement("span");
        if ("marker" in entry) {
          speech.textContent = t("transcripts.mark");
          row.className = "call-transcript-marker";
        } else {
          const speaker = document.createElement("strong");
          speaker.textContent = entry.speaker;
          speech.append(speaker, document.createTextNode(` ${entry.text}`));
        }
        row.append(when, speech);
        let index = rows.length;
        while (index && rows[index - 1].at > entry.at) index--;
        list.insertBefore(row, rows[index]?.node ?? null);
        rows.splice(index, 0, { at: entry.at, node: row });
      }
      if (following) follow();
      else syncJump();
    },
    markGap(at: number, speaker: string, start: number) {
      const key = JSON.stringify(["gap", at, speaker]);
      if (known.has(key)) return;
      known.add(key);
      const following = nearEnd();
      const row = document.createElement("li");
      row.className = "call-transcript-marker";
      const when = document.createElement("time");
      when.dateTime = new Date(at).toISOString();
      const seconds = Math.max(0, Math.floor((at - start) / 1000));
      when.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      const speech = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = speaker;
      speech.append(name, document.createTextNode(` ${t("transcripts.gapSkipped")}`));
      row.append(when, speech);
      let index = rows.length;
      while (index && rows[index - 1].at > at) index--;
      list.insertBefore(row, rows[index]?.node ?? null);
      rows.splice(index, 0, { at, node: row });
      if (following) follow();
      else syncJump();
    },
  };
}
