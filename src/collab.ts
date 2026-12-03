import { t } from "./i18n";

export const checklistStartType = "im.koalachat.checklist";
export const checklistToggleType = "im.koalachat.checklist.toggle";
export const scratchpadEventType = "im.koalachat.scratchpad";

export type ChecklistItem = {
  id: string;
  text: string;
  checked: boolean;
  updatedBy?: string;
};

export type ChecklistSummary = {
  title: string;
  items: ChecklistItem[];
  completedCount: number;
};

export type ScratchpadState = {
  title: string;
  content: string;
  updatedBy: string;
  updatedAt: number;
};

export type RawCollabEvent = {
  id: string;
  sender: string;
  timestamp: number;
  content: Record<string, unknown>;
};

export function buildChecklistContent(title: string, items: string[]): Record<string, unknown> {
  const cleanTitle = title.trim().slice(0, 200) || t("timeline.checklistDefaultTitle");
  const cleanItems = items.map((t) => t.trim().slice(0, 200)).filter(Boolean).slice(0, 30);
  if (!cleanItems.length) throw new Error(t("timeline.checklistEmptyError"));
  const entries = cleanItems.map((text, idx) => ({ id: `item-${idx + 1}`, text }));
  return {
    title: cleanTitle,
    items: entries,
    body: `☑️ ${cleanTitle}\n` + entries.map((e) => `- [ ] ${e.text}`).join("\n"),
  };
}

export function buildChecklistToggleContent(checklistEventId: string, itemId: string, checked: boolean): Record<string, unknown> {
  return {
    "m.relates_to": {
      rel_type: "m.reference",
      event_id: checklistEventId,
    },
    item_id: itemId,
    checked: Boolean(checked),
  };
}

function compareEventOrder(a: { timestamp: number; id: string }, b: { timestamp: number; id: string }): number {
  return a.timestamp - b.timestamp || a.id.localeCompare(b.id);
}

export function aggregateChecklist(
  startContent: Record<string, unknown>,
  relations: RawCollabEvent[],
): ChecklistSummary | undefined {
  const title = typeof startContent.title === "string" && startContent.title.trim()
    ? startContent.title.trim() : t("timeline.checklistFallbackTitle");
  const rawItems = Array.isArray(startContent.items) ? startContent.items : [];
  const validItems: ChecklistItem[] = [];
  const stateById = new Map<string, { checked: boolean; updatedBy?: string; order: { timestamp: number; id: string } }>();

  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as { id?: unknown; text?: unknown; checked?: unknown };
    if (typeof obj.id !== "string" || !obj.id || typeof obj.text !== "string" || !obj.text.trim()) continue;
    validItems.push({ id: obj.id, text: obj.text.trim(), checked: obj.checked === true });
    if (validItems.length >= 30) break;
  }
  if (!validItems.length) return undefined;

  const sorted = relations.slice().sort(compareEventOrder);
  for (const ev of sorted) {
    const itemId = typeof ev.content.item_id === "string" ? ev.content.item_id : "";
    const checked = typeof ev.content.checked === "boolean" ? ev.content.checked : undefined;
    if (!itemId || checked === undefined) continue;
    stateById.set(itemId, {
      checked,
      updatedBy: ev.sender || undefined,
      order: { timestamp: ev.timestamp, id: ev.id },
    });
  }

  let completedCount = 0;
  const items = validItems.map((item) => {
    const latest = stateById.get(item.id);
    const checked = latest ? latest.checked : item.checked;
    if (checked) completedCount++;
    return {
      id: item.id,
      text: item.text,
      checked,
      updatedBy: latest?.updatedBy,
    };
  });
  return { title, items, completedCount };
}

export function buildScratchpadContent(title: string, content: string): Record<string, unknown> {
  const cleanTitle = title.trim().slice(0, 120) || t("common.notesDefaultTitle");
  const cleanBody = content.slice(0, 28_000);
  return {
    title: cleanTitle,
    content: cleanBody,
    body: `📝 ${cleanTitle}\n${cleanBody.slice(0, 200)}`,
  };
}

export function latestScratchpad(events: RawCollabEvent[]): ScratchpadState | undefined {
  if (!events.length) return undefined;
  const sorted = events.slice().sort(compareEventOrder);
  for (let i = sorted.length - 1; i >= 0; i--) {
    const ev = sorted[i];
    if (typeof ev.content.content !== "string") continue;
    return {
      title: typeof ev.content.title === "string" && ev.content.title.trim()
        ? ev.content.title.trim() : t("common.notesDefaultTitle"),
      content: ev.content.content,
      updatedBy: ev.sender,
      updatedAt: ev.timestamp,
    };
  }
  return undefined;
}
