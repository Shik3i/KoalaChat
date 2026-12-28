import type { TranscriptEntry } from "./call-transcript-doc";
import type { TranscriptLiveView } from "./preferences";
import { t } from "./i18n";

/** Call-local document view. The session publishes entries only after the Markdown write succeeds. */
export function bindLiveTranscript(signal: AbortSignal, setView: (view: TranscriptLiveView) => void) {
  const panel = document.querySelector<HTMLElement>("#call-transcript-live");
  if (!panel) return undefined;
  const details = panel.querySelector("details")!;
  const status = panel.querySelector<HTMLElement>("#call-transcript-live-status")!;
  const scroll = panel.querySelector<HTMLElement>("#call-transcript-scroll")!;
  const list = scroll.querySelector<HTMLOListElement>("ol")!;
  const jump = panel.querySelector<HTMLButtonElement>("#call-transcript-jump")!;
  const nearEnd = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 24;
  const syncJump = () => { jump.hidden = nearEnd(); };
  const follow = () => { scroll.scrollTop = scroll.scrollHeight; syncJump(); };
  scroll.addEventListener("scroll", syncJump, { signal, passive: true });
  details.addEventListener("toggle", () => { if (details.open) follow(); }, { signal });
  // The saved choice opens and folds the text (see `render`), so it also holds for the next call.
  details.querySelector("summary")!.addEventListener("click", (event) => {
    event.preventDefault();
    setView(details.open ? "collapsed" : "open");
  }, { signal });
  panel.querySelector("#call-transcript-live-hide")!.addEventListener("click", () => setView("hidden"), { signal });
  jump.addEventListener("click", follow, { signal });

  const rows: { at: number; node: HTMLLIElement }[] = [];
  const known = new Set<string>();
  const clear = () => {
    rows.length = 0;
    known.clear();
    list.replaceChildren();
    panel.hidden = true;
    status.textContent = "";
  };
  signal.addEventListener("abort", clear, { once: true });
  return {
    clear,
    render(visible: boolean, text: string, view: TranscriptLiveView) {
      const appears = panel.hidden && visible && view !== "hidden";
      panel.hidden = !visible || view === "hidden";
      details.open = view !== "collapsed";
      if (appears) follow();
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
  };
}
