import { t } from "./i18n";

export type SlashSnippet = { trigger: string; expansion: string };

export type SlashCommand = {
  trigger: string;
  description: string;
  builtin?: boolean;
};

export function getBuiltinSlashCommands(): readonly SlashCommand[] {
  return [
    { trigger: "shrug", description: t("slash.shrug"), builtin: true },
    { trigger: "spoiler", description: t("slash.spoiler"), builtin: true },
    { trigger: "me", description: t("slash.me"), builtin: true },
    { trigger: "code", description: t("slash.code"), builtin: true },
    { trigger: "table", description: t("slash.table"), builtin: true },
    { trigger: "location", description: t("slash.location"), builtin: true },
    { trigger: "poll", description: t("slash.poll"), builtin: true },
    { trigger: "todo", description: t("slash.todo"), builtin: true },
  ];
}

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

export function matchingSlashCommands(draft: string, snippets: readonly SlashSnippet[],
  botCommands: readonly string[] = []): SlashCommand[] {
  if (!draft.startsWith("/") || draft.includes("\n")) return [];
  const space = draft.indexOf(" ");
  if (space >= 0) return [];
  const query = draft.slice(1).toLowerCase();
  const custom = snippets.map<SlashCommand>((s) => ({
    trigger: s.trigger,
    description: s.expansion.replace(/\s+/gu, " ").trim().slice(0, 60),
  }));
  // In a bot chat the bot's own commands come first and replace built-in ones of the same name.
  const own = botCommands.map<SlashCommand>((trigger) => ({ trigger, description: t("bots.command") }));
  return [...own, ...[...getBuiltinSlashCommands(), ...custom].filter((cmd) => !botCommands.includes(cmd.trigger))]
    .filter((cmd) => cmd.trigger.startsWith(query));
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
    return {
      text: `| ${t("slash.tableColA")} | ${t("slash.tableColB")} |\n| --- | --- |\n| ${t("slash.tableVal1")} | ${t("slash.tableVal2")} |`,
      markdown: true,
    };
  }
  const snippet = snippets.find((item) => item.trigger === cmd);
  if (snippet) {
    return { text: arg ? `${snippet.expansion} ${arg}` : snippet.expansion };
  }
  return { text };
}
