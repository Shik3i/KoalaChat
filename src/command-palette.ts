import { compareText, foldCase, t } from "./i18n";

export type CommandItem = {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  priority?: number;
  run: () => void | Promise<void>;
};

export function scoreCommandItem(rawQuery: string, rawLabel: string, rawKeywords = ""): number {
  const query = foldCase(rawQuery.trim());
  if (!query) return 1;
  const label = foldCase(rawLabel);
  const hay = `${label} ${foldCase(rawKeywords)}`.trim();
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
  let items: CommandItem[] = [];
  let previousFocus: HTMLElement | null = null;
  let ranCommand = false;

  const render = () => {
    const query = input.value.trim();
    visible = items
      .map((item) => ({ item, score: scoreCommandItem(query, item.label, [item.hint, item.keywords].filter(Boolean).join(" ")) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score ||
        (b.item.priority ?? 0) - (a.item.priority ?? 0) || compareText(a.item.label, b.item.label))
      .slice(0, 14)
      .map((entry) => entry.item);
    activeIndex = Math.max(0, Math.min(activeIndex, Math.max(0, visible.length - 1)));
    if (!visible.length) {
      input.removeAttribute("aria-activedescendant");
      list.textContent = t("commands.noResults");
      return;
    }
    list.replaceChildren(...visible.map((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = `command-palette-option-${idx}`;
      btn.setAttribute("role", "option");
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
        ranCommand = true;
        dialog.close();
        void Promise.resolve(item.run()).catch(() => onError(t("common.actionFailed")));
      };
      return btn;
    }));
    input.setAttribute("aria-activedescendant", `command-palette-option-${activeIndex}`);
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
      ranCommand = true;
      dialog.close();
      void Promise.resolve(target.run()).catch(() => onError(t("common.actionFailed")));
    }
  };

  const open = () => {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ranCommand = false;
    items = getItems();
    input.value = "";
    activeIndex = 0;
    render();
    if (!dialog.open) dialog.showModal();
    input.focus();
  };

  // A click on the dimmed area outside the box closes it; the dialog element itself is the target there.
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    items = [];
    visible = [];
    list.replaceChildren();
    const shouldRestore = !ranCommand;
    const target = previousFocus;
    previousFocus = null;
    ranCommand = false;
    if (shouldRestore && target && target.isConnected) {
      const current = document.activeElement;
      if (!current || current === document.body || current === document.documentElement || dialog.contains(current)) {
        target.focus({ preventScroll: true });
      }
    }
  });
  return { open };
}
