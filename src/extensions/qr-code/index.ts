import { t } from "../../i18n";
import type { ExtensionContext, ExtensionMessage, KoalaExtension, PanelAction } from "../../extension-host";
import { canvasToPng, drawQrCode, qrFits, qrPayloadFor, readableImageTypes, readQrCode, type QrReading } from "./qr";

/**
 * QR codes – the reference extension. Read README.md next to this file first.
 *
 * Contributes:
 * - message action "Create QR code" for any message with text (uses the first link if there is one),
 * - message action "Read QR code" for image messages,
 * - paste handler: an image with a QR code pasted into the composer shows what it contains,
 * - commands "QR code from text" and "Read QR code from clipboard" in the command palette.
 *
 * Everything runs locally. Nothing is sent, copied or opened without the owner's click.
 */

/** Shows a generated code with copy/save actions. */
async function showCode(text: string, context: ExtensionContext, title = t("extQr.createTitle")) {
  if (!qrFits(text)) {
    context.status(t("extQr.tooLong"), "error");
    return;
  }
  const body = document.createElement("div");
  body.className = "ext-qr";
  const canvas = document.createElement("canvas");
  canvas.className = "ext-qr-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", t("extQr.canvasLabel", { text: text.slice(0, 120) }));
  const caption = document.createElement("p");
  caption.className = "ext-qr-text";
  caption.textContent = text;
  body.append(canvas, caption);
  await drawQrCode(canvas, text);
  context.showPanel({ title, body, actions: generatedActions(canvas, text, context) });
}

function generatedActions(canvas: HTMLCanvasElement, text: string | (() => string), context: ExtensionContext): PanelAction[] {
  const current = () => (typeof text === "function" ? text() : text);
  const ready = () => {
    if (canvas.hidden || !canvas.width) context.status(t("extQr.nothingYet"), "error");
    return !canvas.hidden && canvas.width > 0;
  };
  return [
    { label: t("extQr.copyImage"), primary: true, run: async () => {
      if (!ready()) return false;
      await context.copyImage(await canvasToPng(canvas));
      context.status(t("extQr.imageCopied"), "success");
      return false;
    } },
    { label: t("extQr.save"), run: async () => {
      if (!ready()) return false;
      await context.download("qr-code.png", await canvasToPng(canvas));
      return false;
    } },
    { label: t("extQr.copyText"), run: async () => {
      await context.copyText(current());
      context.status(t("extQr.textCopied"), "success");
      return false;
    } },
  ];
}

/** Shows what a QR code contains and what can be done with it. */
function showReading(reading: QrReading, context: ExtensionContext, extra: PanelAction[] = []) {
  const body = document.createElement("div");
  body.className = "ext-qr";
  const kind = document.createElement("p");
  kind.className = "setting-hint";
  kind.textContent = t(reading.kind === "link" ? "extQr.foundLink" : reading.kind === "matrix-verification" ? "extQr.foundVerification" : "extQr.foundText");
  body.append(kind);
  const actions: PanelAction[] = [];
  if (reading.kind === "matrix-verification") {
    // A verification code only makes sense inside the verification dialog, which accepts pasted images.
    const hint = document.createElement("p");
    hint.textContent = t("extQr.verificationHint");
    body.append(hint);
  } else {
    const value = document.createElement("p");
    value.className = "ext-qr-text";
    value.textContent = reading.text;
    body.append(value);
    if (reading.kind === "link") actions.push({ label: t("extQr.openLink"), primary: true, run: () => context.openLink(reading.text.trim()) });
    actions.push(
      { label: t("extQr.insertDraft"), primary: reading.kind !== "link", run: () => context.insertDraft(reading.text) },
      { label: t("extQr.copyText"), run: async () => {
        await context.copyText(reading.text);
        context.status(t("extQr.textCopied"), "success");
        return false;
      } },
    );
  }
  context.showPanel({ title: t("extQr.readTitle"), body, actions: [...actions, ...extra] });
}

async function readFromImage(image: Blob, context: ExtensionContext, extra: PanelAction[] = []): Promise<boolean> {
  let reading: QrReading | undefined;
  try {
    reading = await readQrCode(image);
  } catch {
    context.status(t("extQr.unreadable"), "error");
    return false;
  }
  if (!reading) return false;
  showReading(reading, context, extra);
  return true;
}

function messageText(message: ExtensionMessage) {
  return qrPayloadFor(message.body);
}

export const qrCodeExtension: KoalaExtension = {
  id: "qr-code",
  name: () => t("extQr.name"),
  description: () => t("extQr.description"),
  summary: () => t("extQr.summary"),
  capabilities: ["no-network", "no-send", "no-keys"],
  docsUrl: "https://github.com/Shik3i/KoalaChat/blob/main/src/extensions/qr-code/README.md",
  enabledByDefault: true,
  messageActions: [
    {
      id: "create",
      label: () => t("extQr.createAction"),
      appliesTo: (message) => !message.image && qrFits(messageText(message)),
      run: (message, context) => showCode(messageText(message), context),
    },
    {
      id: "read",
      label: () => t("extQr.readAction"),
      appliesTo: (message) => Boolean(message.image && readableImageTypes.has(message.image.mime)),
      run: async (message, context) => {
        const bytes = await message.image!.load();
        const found = await readFromImage(new Blob([new Uint8Array(bytes)], { type: message.image!.mime }), context);
        if (!found) context.status(t("extQr.noneFound"), "error");
      },
    },
  ],
  pasteHandlers: [
    {
      id: "read-pasted",
      accepts: (file) => readableImageTypes.has(file.type),
      handle: async (file, context) => {
        // Only take over when the image really contains a code; otherwise it is attached as usual.
        const found = await readFromImage(file, context, [
          { label: t("extQr.attachAnyway"), run: () => context.attachFile(file) },
        ]);
        return found ? "consumed" : "pass";
      },
    },
  ],
  commands: [
    {
      id: "from-text",
      label: () => t("extQr.commandCreate"),
      hint: () => t("extQr.commandCreateHint"),
      keywords: "qr code generator",
      run: async (context) => {
        const body = document.createElement("div");
        body.className = "ext-qr";
        const input = document.createElement("textarea");
        input.rows = 3;
        input.maxLength = 2_000;
        input.placeholder = t("extQr.inputPlaceholder");
        input.setAttribute("aria-label", t("extQr.inputPlaceholder"));
        const canvas = document.createElement("canvas");
        canvas.className = "ext-qr-canvas";
        canvas.hidden = true;
        const note = document.createElement("p");
        note.className = "setting-hint";
        body.append(input, canvas, note);
        let timer: ReturnType<typeof setTimeout> | undefined;
        input.oninput = () => {
          clearTimeout(timer);
          timer = setTimeout(async () => {
            const text = input.value.trim();
            note.textContent = text && !qrFits(text) ? t("extQr.tooLong") : "";
            canvas.hidden = !text || !qrFits(text);
            if (!canvas.hidden) await drawQrCode(canvas, text);
          }, 180);
        };
        context.showPanel({ title: t("extQr.createTitle"), body, actions: generatedActions(canvas, () => input.value.trim(), context) });
        input.focus();
      },
    },
    {
      id: "read-clipboard",
      label: () => t("extQr.commandRead"),
      hint: () => t("extQr.commandReadHint"),
      keywords: "qr code scan clipboard",
      run: async (context) => {
        const png = await context.readClipboardImage();
        if (!png) {
          context.status(t("extQr.clipboardEmpty"), "error");
          return;
        }
        if (!await readFromImage(new Blob([new Uint8Array(png)], { type: "image/png" }), context)) context.status(t("extQr.noneFound"), "error");
      },
    },
  ],
};
