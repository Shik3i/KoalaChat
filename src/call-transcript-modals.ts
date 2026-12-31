/**
 * In-app modals for saved call transcripts:
 * - Markdown viewer modal (opens first on "Öffnen", with Raw toggle, Copy, Audio, and Open externally).
 * - Archived audio modal (listen section by section with auto-advance & speaker filter, or save as WAV).
 */
import { format } from "./format";
import { formatDateTime, t } from "./i18n";
import type { Platform } from "./platform";

function stripFrontMatterAndComments(markdown: string): string {
  const withoutFront = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/u, "");
  return withoutFront.replace(/<!--\s*koalachat:[^\n]*?-->\r?\n?/gu, "").trimStart();
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function openTranscriptMarkdownModal(options: {
  title: string;
  file: string;
  content: string;
  hasAudio?: boolean;
  onAudio?(): void;
  onOpenExternal?(): Promise<void>;
  onCopy(text: string): Promise<void>;
  onOpenLink?(url: string): void;
  signal?: AbortSignal;
}) {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  const dialog = document.createElement("dialog");
  dialog.className = "confirm-dialog transcript-viewer-dialog";
  dialog.setAttribute("aria-label", options.title);

  const head = document.createElement("div");
  head.className = "transcript-modal-head";
  const headingWrap = document.createElement("div");
  headingWrap.className = "transcript-modal-title";
  const heading = document.createElement("h2");
  heading.textContent = options.title;
  const sub = document.createElement("span");
  sub.className = "setting-hint";
  sub.textContent = options.file;
  headingWrap.append(heading, sub);

  const toolbar = document.createElement("div");
  toolbar.className = "transcript-modal-toolbar";

  let mode: "markdown" | "raw" = "markdown";
  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.textContent = t("common.copy");
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "transcript-modal-close";
  closeBtn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;
  closeBtn.setAttribute("aria-label", t("common.close"));

  toolbar.append(toggleBtn, copyBtn);
  if (options.hasAudio && options.onAudio) {
    const audioBtn = document.createElement("button");
    audioBtn.type = "button";
    audioBtn.textContent = t("transcripts.audioOpen");
    audioBtn.onclick = () => {
      options.onAudio?.();
    };
    toolbar.append(audioBtn);
  }
  if (options.onOpenExternal) {
    const extBtn = document.createElement("button");
    extBtn.type = "button";
    extBtn.textContent = t("transcripts.openExternal");
    extBtn.onclick = () => {
      void options.onOpenExternal?.().catch((error) => {
        status.textContent = error instanceof Error ? error.message : String(error);
      });
    };
    toolbar.append(extBtn);
  }
  toolbar.append(closeBtn);
  head.append(headingWrap, toolbar);

  const status = document.createElement("p");
  status.className = "setting-hint transcript-modal-status";
  status.setAttribute("role", "status");

  const body = document.createElement("div");
  body.className = "transcript-modal-body";
  const mdEl = document.createElement("div");
  mdEl.className = "transcript-markdown message-body";
  const rawEl = document.createElement("pre");
  rawEl.className = "transcript-raw";
  rawEl.textContent = options.content;

  const renderMarkdown = () => {
    if (mdEl.childNodes.length) return;
    const tpl = document.createElement("template");
    tpl.innerHTML = format(stripFrontMatterAndComments(options.content));
    mdEl.replaceChildren(tpl.content);
  };
  mdEl.addEventListener("click", (event) => {
    const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a[href]");
    if (!anchor) return;
    event.preventDefault();
    const href = anchor.getAttribute("href");
    if (href && /^https?:\/\//iu.test(href)) options.onOpenLink?.(href);
  });

  const applyMode = (next: "markdown" | "raw") => {
    mode = next;
    if (mode === "markdown") {
      renderMarkdown();
      mdEl.hidden = false;
      rawEl.hidden = true;
      toggleBtn.textContent = t("panels.attachmentViewRaw");
    } else {
      mdEl.hidden = true;
      rawEl.hidden = false;
      toggleBtn.textContent = t("panels.attachmentViewMarkdown");
    }
  };
  toggleBtn.onclick = () => applyMode(mode === "markdown" ? "raw" : "markdown");
  copyBtn.onclick = () => {
    void options.onCopy(options.content).then(
      () => { status.textContent = t("common.copied"); },
      (error) => { status.textContent = error instanceof Error ? error.message : String(error); },
    );
  };

  body.append(mdEl, rawEl);
  dialog.append(head, status, body);
  document.body.append(dialog);
  applyMode("markdown");

  const cleanup = () => {
    options.signal?.removeEventListener("abort", onAbort);
    dialog.remove();
    if (opener?.isConnected) opener.focus();
  };
  const close = () => {
    if (dialog.open) dialog.close();
    cleanup();
  };
  const onAbort = () => close();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  closeBtn.onclick = close;
  dialog.oncancel = (event) => { event.preventDefault(); close(); };
  dialog.addEventListener("click", (event) => { if (event.target === dialog) close(); });
  dialog.showModal();
  closeBtn.focus();
}

export function openTranscriptAudioModal(options: {
  title: string;
  file: string;
  platform: Platform;
  signal?: AbortSignal;
}) {
  const { platform, file } = options;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  const dialog = document.createElement("dialog");
  dialog.className = "confirm-dialog transcript-audio-dialog";
  dialog.setAttribute("aria-label", `${options.title} — ${t("transcripts.audioTitle")}`);

  const head = document.createElement("div");
  head.className = "transcript-modal-head";
  const headingWrap = document.createElement("div");
  headingWrap.className = "transcript-modal-title";
  const heading = document.createElement("h2");
  heading.textContent = options.title;
  const sub = document.createElement("span");
  sub.className = "setting-hint";
  sub.textContent = t("transcripts.audioTitle");
  headingWrap.append(heading, sub);

  const headActions = document.createElement("div");
  headActions.className = "transcript-modal-toolbar";
  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.textContent = t("transcripts.audioSave");
  saveBtn.disabled = true;
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "transcript-modal-close";
  closeBtn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;
  closeBtn.setAttribute("aria-label", t("common.close"));
  headActions.append(saveBtn, closeBtn);
  head.append(headingWrap, headActions);

  const controlsRow = document.createElement("div");
  controlsRow.className = "transcript-audio-controls-row";
  const speakerSelect = document.createElement("select");
  speakerSelect.setAttribute("aria-label", t("transcripts.speakers"));
  speakerSelect.append(new Option(t("transcripts.audioAllSpeakers"), ""));
  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.textContent = "←";
  prevBtn.setAttribute("aria-label", t("transcripts.audioPrev"));
  prevBtn.disabled = true;
  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.textContent = "→";
  nextBtn.setAttribute("aria-label", t("transcripts.audioNext"));
  nextBtn.disabled = true;
  const autoNextLabel = document.createElement("label");
  autoNextLabel.className = "setting-checkbox transcript-audio-auto";
  const autoNext = document.createElement("input");
  autoNext.type = "checkbox";
  autoNext.checked = true;
  autoNextLabel.append(autoNext, document.createTextNode(" " + t("transcripts.audioAutoNext")));
  controlsRow.append(speakerSelect, prevBtn, nextBtn, autoNextLabel);

  const nowPlaying = document.createElement("p");
  nowPlaying.className = "setting-hint transcript-audio-now";
  nowPlaying.setAttribute("role", "status");

  const audioEl = document.createElement("audio");
  audioEl.controls = true;
  audioEl.preload = "none";
  audioEl.className = "transcript-audio-player";

  const status = document.createElement("p");
  status.className = "setting-hint transcript-modal-status";
  status.setAttribute("role", "status");

  const list = document.createElement("ul");
  list.className = "transcript-audio-list";

  dialog.append(head, controlsRow, nowPlaying, audioEl, status, list);
  document.body.append(dialog);

  let closed = false;
  let currentUrl: string | undefined;
  let loadGen = 0;
  let allSegments: Array<{ session: string; seq: number; at: number; speaker: string; source: string; bytes: number; durationMs: number }> = [];
  let visibleSegments: typeof allSegments = [];
  let currentIndex = -1;

  const revokeUrl = () => {
    if (currentUrl) {
      URL.revokeObjectURL(currentUrl);
      currentUrl = undefined;
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    loadGen++;
    audioEl.pause();
    audioEl.removeAttribute("src");
    revokeUrl();
    options.signal?.removeEventListener("abort", onAbort);
    dialog.remove();
    if (opener?.isConnected) opener.focus();
  };
  const close = () => {
    if (dialog.open) dialog.close();
    cleanup();
  };
  const onAbort = () => close();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  closeBtn.onclick = close;
  dialog.oncancel = (event) => { event.preventDefault(); close(); };
  dialog.addEventListener("click", (event) => { if (event.target === dialog) close(); });

  const unknownSpeakerSentinel = "__unknown__";
  const speakerValue = (name: string) => name || unknownSpeakerSentinel;
  const speakerLabel = (name: string) => name || t("transcripts.audioUnknownSpeaker");

  const updateNav = () => {
    prevBtn.disabled = currentIndex <= 0;
    nextBtn.disabled = currentIndex < 0 || currentIndex >= visibleSegments.length - 1;
    saveBtn.disabled = !visibleSegments.length || !platform.saveTranscriptAudio;
    for (const [idx, item] of Array.from(list.children).entries()) {
      item.setAttribute("aria-current", String(idx === currentIndex));
    }
  };

  const playIndex = async (index: number, autoplay = true) => {
    const seg = visibleSegments[index];
    if (!seg || !platform.readTranscriptAudioSegment) return;
    currentIndex = index;
    updateNav();
    const run = ++loadGen;
    nowPlaying.textContent = `${speakerLabel(seg.speaker)} · ${formatDateTime(seg.at, { dateStyle: "short", timeStyle: "medium" })} (${formatDuration(seg.durationMs)})`;
    status.textContent = t("transcripts.audioLoading");
    try {
      const bytes = await platform.readTranscriptAudioSegment(file, seg.session, seg.seq);
      if (closed || run !== loadGen) return;
      revokeUrl();
      currentUrl = URL.createObjectURL(new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: "audio/wav" }));
      audioEl.src = currentUrl;
      status.textContent = "";
      if (autoplay) void audioEl.play().catch(() => {});
      const activeItem = list.children[index] as HTMLElement | undefined;
      activeItem?.scrollIntoView({ block: "nearest" });
    } catch (error) {
      if (!closed && run === loadGen) {
        status.textContent = error instanceof Error ? error.message : String(error);
      }
    }
  };

  const renderList = () => {
    const filter = speakerSelect.value;
    visibleSegments = filter ? allSegments.filter((seg) => speakerValue(seg.speaker) === filter) : allSegments;
    currentIndex = -1;
    list.replaceChildren(...visibleSegments.map((seg, idx) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "transcript-audio-row";
      const time = document.createElement("span");
      time.className = "transcript-audio-time";
      time.textContent = formatDateTime(seg.at, { timeStyle: "medium" });
      const who = document.createElement("strong");
      who.textContent = speakerLabel(seg.speaker);
      const dur = document.createElement("span");
      dur.className = "setting-hint";
      dur.textContent = formatDuration(seg.durationMs);
      btn.append(time, who, dur);
      btn.onclick = () => void playIndex(idx, true);
      li.append(btn);
      return li;
    }));
    updateNav();
    if (!visibleSegments.length) {
      status.textContent = t("transcripts.whisperNoAudio");
    }
  };

  speakerSelect.onchange = () => {
    audioEl.pause();
    revokeUrl();
    audioEl.removeAttribute("src");
    nowPlaying.textContent = "";
    renderList();
  };
  prevBtn.onclick = () => { if (currentIndex > 0) void playIndex(currentIndex - 1, true); };
  nextBtn.onclick = () => { if (currentIndex + 1 < visibleSegments.length) void playIndex(currentIndex + 1, true); };
  audioEl.addEventListener("ended", () => {
    if (autoNext.checked && currentIndex + 1 < visibleSegments.length) {
      void playIndex(currentIndex + 1, true);
    }
  });
  saveBtn.onclick = async () => {
    if (!platform.saveTranscriptAudio) return;
    saveBtn.disabled = true;
    status.textContent = t("transcripts.audioSaving");
    try {
      const chosenSpeaker = speakerSelect.value || undefined;
      const result = await platform.saveTranscriptAudio(file, chosenSpeaker);
      if (closed) return;
      if (result.saved) {
        status.textContent = t("transcripts.audioSaved", {
          count: result.sections ?? visibleSegments.length,
          duration: formatDuration(result.durationMs ?? 0),
        });
      } else {
        status.textContent = "";
      }
    } catch (error) {
      if (!closed) status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      if (!closed) updateNav();
    }
  };

  dialog.showModal();
  closeBtn.focus();
  status.textContent = t("transcripts.audioLoading");
  if (!platform.listTranscriptAudioSegments) {
    status.textContent = t("transcripts.desktopOnly");
    return;
  }
  void platform.listTranscriptAudioSegments(file).then((segments) => {
    if (closed) return;
    allSegments = segments;
    const rawSpeakers = [...new Set(segments.map((s) => s.speaker))];
    speakerSelect.replaceChildren(
      new Option(t("transcripts.audioAllSpeakers"), ""),
      ...rawSpeakers.map((s) => new Option(speakerLabel(s), speakerValue(s))),
    );
    speakerSelect.hidden = rawSpeakers.length <= 1;
    status.textContent = t("transcripts.audioKept", { count: segments.length });
    renderList();
    if (segments.length) void playIndex(0, false);
  }).catch((error) => {
    if (!closed) status.textContent = error instanceof Error ? error.message : String(error);
  });
}
