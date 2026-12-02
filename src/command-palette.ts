export type CommandItem = {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  run: () => void | Promise<void>;
};

export function scoreCommandItem(rawQuery: string, rawLabel: string, rawKeywords = ""): number {
  const query = rawQuery.trim().toLocaleLowerCase("de");
  if (!query) return 1;
  const label = rawLabel.toLocaleLowerCase("de");
  const hay = `${label} ${rawKeywords.toLocaleLowerCase("de")}`.trim();
  if (label === query) return 1000;
  if (label.startsWith(query)) return 800 - label.length;
  const idx = hay.indexOf(query);
  if (idx >= 0) return 500 - idx;
  let qi = 0;
  let score = 100;
  for (let i = 0; i < hay.length && qi < query.length; i++) {
    if (hay[i] === query[qi]) {
      qi++;
      score += 5;
    }
  }
  return qi === query.length ? score : 0;
}

export function bindCommandPalette(getItems: () => CommandItem[], onError: (msg: string) => void) {
  const dialog = document.getElementById("command-palette") as HTMLDialogElement | null;
  const input = document.getElementById("command-palette-input") as HTMLInputElement | null;
  const list = document.getElementById("command-palette-list");
  if (!dialog || !input || !list) return { open: () => {} };

  let activeIndex = 0;
  let visible: CommandItem[] = [];

  const render = () => {
    const query = input.value;
    visible = getItems()
      .map((item) => ({ item, score: scoreCommandItem(query, item.label, item.hint ?? item.keywords) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label, "de"))
      .slice(0, 14)
      .map((entry) => entry.item);
    activeIndex = Math.max(0, Math.min(activeIndex, Math.max(0, visible.length - 1)));
    if (!visible.length) {
      list.textContent = "Keine passenden Befehle oder Chats.";
      return;
    }
    list.replaceChildren(...visible.map((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-selected", String(idx === activeIndex));
      const strong = document.createElement("span");
      strong.textContent = item.label;
      btn.append(strong);
      if (item.hint) {
        const hint = document.createElement("small");
        hint.textContent = item.hint;
        btn.append(hint);
      }
      btn.onclick = () => {
        dialog.close();
        void Promise.resolve(item.run()).catch(() => onError("Aktion fehlgeschlagen."));
      };
      return btn;
    }));
  };

  input.oninput = () => {
    activeIndex = 0;
    render();
  };
  input.onkeydown = (event) => {
    if (event.key === "ArrowDown" && visible.length) {
      event.preventDefault();
      activeIndex = (activeIndex + 1) % visible.length;
      render();
    } else if (event.key === "ArrowUp" && visible.length) {
      event.preventDefault();
      activeIndex = (activeIndex - 1 + visible.length) % visible.length;
      render();
    } else if (event.key === "Enter" && visible[activeIndex]) {
      event.preventDefault();
      const target = visible[activeIndex];
      dialog.close();
      void Promise.resolve(target.run()).catch(() => onError("Aktion fehlgeschlagen."));
    }
  };

  const open = () => {
    input.value = "";
    activeIndex = 0;
    render();
    if (!dialog.open) dialog.showModal();
    input.focus();
  };

  return { open };
}
