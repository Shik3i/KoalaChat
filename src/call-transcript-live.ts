import type { TranscriptEntry } from "./call-transcript-doc";
import type { TranscriptLiveView } from "./preferences";
import { replaceWordAt, tokenizeLineWords } from "./call-transcript-words";
import { t } from "./i18n";

export type LiveTranscriptHandlers = {
  suggestWord?(input: { word: string; lineText: string; contextLines: readonly string[]; signal: AbortSignal }): Promise<string[] | undefined>;
  onWordEdit?(input: { at: number; speaker: string; oldText: string; newText: string; addToGlossary: boolean; term: string }): void;
  setView?(view: TranscriptLiveView): void;
};

/** Call-local document view with clickable words for inline correction and optional local mini-LLM suggestions. */
export function bindLiveTranscript(signal: AbortSignal, handlers: LiveTranscriptHandlers = {}) {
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
    handlers.setView?.(details.open ? "collapsed" : "open");
  }, { signal });
  panel.querySelector("#call-transcript-live-hide")?.addEventListener("click", () => handlers.setView?.("hidden"), { signal });
  jump.addEventListener("click", follow, { signal });

  const rows: { at: number; speaker?: string; text?: string; node: HTMLLIElement }[] = [];
  const known = new Set<string>();
  const tentativeRows = new Map<string, HTMLLIElement>();
  let popover: HTMLElement | undefined;
  let suggestAbort: AbortController | undefined;

  const closePopover = () => {
    suggestAbort?.abort();
    suggestAbort = undefined;
    popover?.remove();
    popover = undefined;
  };

  const renderSpeechWords = (speech: HTMLElement, entry: { at: number; speaker: string; text: string }) => {
    const speaker = document.createElement("strong");
    speaker.textContent = entry.speaker;
    const nodes: (Node | string)[] = [speaker, document.createTextNode(" ")];
    const rowRecord = rows.find((item) => item.at === entry.at && item.speaker === entry.speaker);
    for (const token of tokenizeLineWords(entry.text)) {
      if (token.kind === "sep") {
        nodes.push(document.createTextNode(token.text));
      } else {
        const wordBtn = document.createElement("button");
        wordBtn.type = "button";
        wordBtn.className = "transcript-word";
        wordBtn.textContent = token.text;
        wordBtn.title = t("transcripts.wordEditTitle");
        wordBtn.onclick = (event) => {
          event.stopPropagation();
          openWordEditor(wordBtn, rowRecord ? { at: entry.at, speaker: entry.speaker, text: rowRecord.text ?? entry.text } : entry, token.index, token.text, speech);
        };
        nodes.push(wordBtn);
      }
    }
    speech.replaceChildren(...nodes);
  };

  const openWordEditor = (
    anchor: HTMLButtonElement,
    entry: { at: number; speaker: string; text: string },
    wordIndex: number,
    originalWord: string,
    speechEl: HTMLElement,
  ) => {
    closePopover();
    const box = document.createElement("div");
    box.className = "transcript-word-popover";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", t("transcripts.wordEditTitle"));

    const form = document.createElement("form");
    const input = document.createElement("input");
    input.type = "text";
    input.value = originalWord;
    input.maxLength = 60;
    input.autocomplete = "off";
    const actions = document.createElement("div");
    actions.className = "transcript-word-actions";
    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "primary";
    saveBtn.textContent = t("transcripts.wordEditSave");
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = t("transcripts.wordEditCancel");
    cancelBtn.onclick = closePopover;
    actions.append(saveBtn, cancelBtn);

    const glossaryLabel = document.createElement("label");
    glossaryLabel.className = "setting-checkbox transcript-word-glossary";
    const glossaryBox = document.createElement("input");
    glossaryBox.type = "checkbox";
    glossaryBox.checked = true;
    const glossaryText = document.createElement("span");
    glossaryText.textContent = t("transcripts.wordEditAddGlossary");
    glossaryLabel.append(glossaryBox, glossaryText);

    const chipsBox = document.createElement("div");
    chipsBox.className = "transcript-word-chips";
    const hint = document.createElement("p");
    hint.className = "setting-hint transcript-word-hint";
    hint.textContent = handlers.suggestWord ? t("transcripts.wordEditSuggesting") : t("transcripts.wordEditNoLocal");

    const commit = (replacement: string) => {
      const clean = replacement.trim();
      if (!clean) { closePopover(); return; }
      const oldText = entry.text;
      const newText = replaceWordAt(oldText, wordIndex, clean);
      if (newText !== oldText) {
        const rec = rows.find((item) => item.at === entry.at && item.speaker === entry.speaker && item.text === oldText);
        if (rec) rec.text = newText;
        known.delete(JSON.stringify([entry.at, entry.speaker, oldText]));
        known.add(JSON.stringify([entry.at, entry.speaker, newText]));
        renderSpeechWords(speechEl, { at: entry.at, speaker: entry.speaker, text: newText });
        handlers.onWordEdit?.({
          at: entry.at,
          speaker: entry.speaker,
          oldText,
          newText,
          addToGlossary: glossaryBox.checked,
          term: clean,
        });
      }
      closePopover();
    };

    form.onsubmit = (event) => {
      event.preventDefault();
      commit(input.value);
    };
    input.onkeydown = (event) => {
      if (event.key === "Escape") { event.preventDefault(); closePopover(); }
    };

    form.append(input, chipsBox, hint, glossaryLabel, actions);
    box.append(form);
    panel.append(box);
    popover = box;
    // Keep popover neatly placed near the clicked word inside the drawer.
    const panelRect = panel.getBoundingClientRect();
    const wordRect = anchor.getBoundingClientRect();
    box.style.top = `${Math.max(36, Math.min(panelRect.height - 10, wordRect.bottom - panelRect.top + 6))}px`;
    box.style.left = `${Math.max(8, Math.min(panelRect.width - 250, wordRect.left - panelRect.left))}px`;
    input.focus();
    input.select();

    if (handlers.suggestWord) {
      const abort = new AbortController();
      suggestAbort = abort;
      const contextLines = rows
        .filter((item) => item.text && item.at !== entry.at)
        .slice(-4)
        .map((item) => `${item.speaker ?? ""}: ${item.text}`);
      void handlers.suggestWord({
        word: originalWord,
        lineText: entry.text,
        contextLines,
        signal: abort.signal,
      }).then((suggestions) => {
        if (abort.signal.aborted || popover !== box) return;
        if (!suggestions) {
          hint.textContent = t("transcripts.wordEditNoLocal");
          return;
        }
        if (!suggestions.length) {
          hint.textContent = t("transcripts.wordEditNoSuggestions");
          return;
        }
        hint.hidden = true;
        for (const candidate of suggestions) {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "transcript-word-chip";
          chip.textContent = candidate;
          chip.onclick = () => commit(candidate);
          chipsBox.append(chip);
        }
      }).catch(() => {
        if (!abort.signal.aborted && popover === box) hint.textContent = t("transcripts.wordEditNoSuggestions");
      });
    }
  };

  document.addEventListener("pointerdown", (event) => {
    if (popover && !popover.contains(event.target as Node)) closePopover();
  }, { signal });

  const clearTentative = (speaker?: string) => {
    if (speaker !== undefined) {
      tentativeRows.get(speaker)?.remove();
      tentativeRows.delete(speaker);
      return;
    }
    for (const node of tentativeRows.values()) node.remove();
    tentativeRows.clear();
  };

  const clear = () => {
    closePopover();
    clearTentative();
    rows.length = 0;
    known.clear();
    list.replaceChildren();
    panel.hidden = true;
    status.textContent = "";
  };
  signal.addEventListener("abort", clear, { once: true });

  return {
    clear,
    render(visible: boolean, text: string, view: TranscriptLiveView = "open") {
      const appears = panel.hidden && visible && view !== "hidden";
      if (!visible || view === "hidden" || view === "collapsed") closePopover();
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
        const rec: { at: number; speaker?: string; text?: string; node: HTMLLIElement } = {
          at: entry.at,
          speaker: "marker" in entry ? undefined : entry.speaker,
          text: "marker" in entry ? undefined : entry.text,
          node: row,
        };
        let index = rows.length;
        while (index && rows[index - 1].at > entry.at) index--;
        rows.splice(index, 0, rec);
        if ("marker" in entry) {
          speech.textContent = t("transcripts.mark");
          row.className = "call-transcript-marker";
        } else {
          renderSpeechWords(speech, entry);
        }
        row.append(when, speech);
        list.insertBefore(row, rows[index + 1]?.node ?? null);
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
    setTentative(speaker: string, text: string) {
      const clean = text.trim();
      if (!clean) {
        clearTentative(speaker);
        return;
      }
      const following = nearEnd();
      let row = tentativeRows.get(speaker);
      if (!row) {
        row = document.createElement("li");
        row.className = "call-transcript-tentative";
        row.setAttribute("aria-live", "off");
        tentativeRows.set(speaker, row);
      }
      const time = document.createElement("time");
      time.textContent = "…";
      const speech = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = speaker;
      speech.append(name, document.createTextNode(` ${clean}`));
      row.replaceChildren(time, speech);
      list.append(row);
      if (following) follow();
    },
    clearTentative,
  };
}
