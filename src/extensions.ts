export type SlashSnippet = { trigger: string; expansion: string };

export type SlashCommand = {
  trigger: string;
  description: string;
  builtin?: boolean;
};

export const builtinSlashCommands: readonly SlashCommand[] = [
  { trigger: "shrug", description: "Fügt ¯\\_(ツ)_/¯ an den Text an", builtin: true },
  { trigger: "spoiler", description: "Formatiert als ||Spoiler||", builtin: true },
  { trigger: "me", description: "Formatiert als *Aktion*", builtin: true },
  { trigger: "code", description: "Fügt einen Markdown-Codeblock ein", builtin: true },
  { trigger: "table", description: "Fügt eine Markdown-Tabelle ein", builtin: true },
  { trigger: "location", description: "Standort senden: /location 52.52,13.40 Berlin", builtin: true },
  { trigger: "poll", description: "Umfrage starten: /poll Frage | A | B", builtin: true },
  { trigger: "todo", description: "Checkliste senden: /todo Titel | Punkt 1 | Punkt 2", builtin: true },
];

export function parseSlashSnippets(value: unknown): SlashSnippet[] {
  if (!Array.isArray(value)) return [];
  const result: SlashSnippet[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rawTrigger = (entry as { trigger?: unknown }).trigger;
    const rawExpansion = (entry as { expansion?: unknown }).expansion;
    if (typeof rawTrigger !== "string" || typeof rawExpansion !== "string") continue;
    const trigger = rawTrigger.trim().replace(/^\/+/u, "").toLowerCase();
    const expansion = rawExpansion.slice(0, 4_000);
    if (!/^[a-z0-9_-]{1,32}$/.test(trigger) || !expansion.trim() || seen.has(trigger)) continue;
    seen.add(trigger);
    result.push({ trigger, expansion });
    if (result.length >= 32) break;
  }
  return result;
}

export function matchingSlashCommands(draft: string, snippets: readonly SlashSnippet[]): SlashCommand[] {
  if (!draft.startsWith("/") || draft.includes("\n")) return [];
  const space = draft.indexOf(" ");
  if (space >= 0) return [];
  const query = draft.slice(1).toLowerCase();
  const custom = snippets.map<SlashCommand>((s) => ({
    trigger: s.trigger,
    description: s.expansion.replace(/\s+/gu, " ").trim().slice(0, 60),
  }));
  return [...builtinSlashCommands, ...custom].filter((cmd) => cmd.trigger.startsWith(query));
}

export function expandSlashCommand(text: string, snippets: readonly SlashSnippet[]): { text: string; markdown?: boolean } {
  if (!text.startsWith("/")) return { text };
  const match = /^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/iu.exec(text.trimStart());
  if (!match) return { text };
  const cmd = match[1].toLowerCase();
  const arg = (match[2] ?? "").trim();

  if (cmd === "shrug") return { text: arg ? `${arg} ¯\\_(ツ)_/¯` : "¯\\_(ツ)_/¯" };
  if (cmd === "spoiler" && arg) return { text: `||${arg}||`, markdown: true };
  if (cmd === "me" && arg) return { text: `*${arg}*`, markdown: true };
  if (cmd === "code") {
    const lang = /^[a-z0-9_+-]{1,24}$/i.test(arg) ? arg : "";
    return { text: `\`\`\`${lang}\n${lang ? "" : arg}\n\`\`\``, markdown: true };
  }
  if (cmd === "table") {
    return { text: "| Spalte A | Spalte B |\n| --- | --- |\n| Wert 1 | Wert 2 |", markdown: true };
  }
  const snippet = snippets.find((item) => item.trigger === cmd);
  if (snippet) {
    return { text: arg ? `${snippet.expansion} ${arg}` : snippet.expansion };
  }
  return { text };
}
