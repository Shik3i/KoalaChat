import type { Message } from "./connector";

export type ChatExportFormat = "json" | "html" | "txt";

function escapeHtml(text: string): string {
  return text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

/** Exports room messages safely in JSON, standalone escaped HTML, or plain TXT (no external assets). */
export function formatChatExport(
  roomName: string,
  roomId: string,
  messages: readonly Message[],
  format: ChatExportFormat,
  senderLabel: (msg: Message) => string = (msg) => msg.senderName || msg.sender,
): { fileName: string; content: string; mime: string } {
  const safeSlug = roomName.toLowerCase().replace(/[^a-z0-9äöüß_-]+/giu, "-").replace(/^-+|-+$/gu, "").slice(0, 48) || "chat";
  const ordered = [...messages].sort((a, b) => a.timestamp - b.timestamp);

  if (format === "json") {
    const payload = {
      exportedAt: new Date().toISOString(),
      roomId,
      roomName,
      messageCount: ordered.length,
      messages: ordered.map((msg) => ({
        id: msg.id,
        sender: msg.sender,
        senderName: senderLabel(msg),
        timestamp: msg.timestamp,
        isoTime: msg.timestamp ? new Date(msg.timestamp).toISOString() : undefined,
        body: msg.body,
        ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
        ...(msg.edited ? { edited: true } : {}),
        ...(msg.attachment ? { attachment: { name: msg.attachment.name, size: msg.attachment.size } } : {}),
      })),
    };
    return {
      fileName: `${safeSlug}.json`,
      content: JSON.stringify(payload, null, 2),
      mime: "application/json",
    };
  }

  if (format === "html") {
    const rows = ordered.map((msg) => {
      const time = msg.timestamp ? new Date(msg.timestamp).toLocaleString() : "";
      const body = escapeHtml(msg.body || (msg.attachment ? `[${msg.attachment.name}]` : ""));
      return `<article class="msg"><header><strong>${escapeHtml(senderLabel(msg))}</strong> <time>${escapeHtml(time)}</time></header><p>${body.replace(/\n/gu, "<br>")}</p></article>`;
    }).join("\n");
    const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${escapeHtml(roomName)}</title>` +
      `<style>body{font-family:system-ui,sans-serif;max-width:780px;margin:2rem auto;padding:0 1rem;color:#1b1f23;line-height:1.45}` +
      `.msg{border-bottom:1px solid #e5e7eb;padding:.65rem 0}time{color:#6b7280;font-size:.82rem}p{margin:.25rem 0 0;white-space:pre-wrap}</style>` +
      `</head><body><h1>${escapeHtml(roomName)}</h1><p>${ordered.length} Nachrichten · ${escapeHtml(roomId)}</p>${rows}</body></html>`;
    return { fileName: `${safeSlug}.html`, content: html, mime: "text/html" };
  }

  const lines = [
    `${roomName} (${roomId})`,
    `${ordered.length} messages`,
    "",
    ...ordered.map((msg) => {
      const time = msg.timestamp ? new Date(msg.timestamp).toISOString().replace("T", " ").slice(0, 19) : "";
      const body = msg.body || (msg.attachment ? `[${msg.attachment.name}]` : "");
      return `[${time}] ${senderLabel(msg)}: ${body}`;
    }),
  ];
  return { fileName: `${safeSlug}.txt`, content: lines.join("\n"), mime: "text/plain" };
}
