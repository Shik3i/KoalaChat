import { VerificationMethod } from "matrix-js-sdk/lib/types.js";
import {
  VerificationPhase, VerificationRequestEvent, VerifierEvent,
  type ShowQrCodeCallbacks, type ShowSasCallbacks, type VerificationRequest, type Verifier,
} from "matrix-js-sdk/lib/crypto-api/index.js";
import { t } from "./i18n";
import type { MatrixConnector } from "./matrix";
import { drawVerificationCode, readVerificationCode } from "./device-qr";
import type { Platform } from "./platform";

export function renderVerificationTemplate(): string {
  return `
  <dialog id="device-verification" class="verification-dialog" aria-labelledby="verification-title">
    <header class="verification-head">
      <span class="verification-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v5c0 4.5 3 8.2 7 10 4-1.8 7-5.500 7-10V6z"/><path d="m9 12 2.200 2.200L15.500 10"/></svg></span>
      <div>
        <h2 id="verification-title" data-i18n="verification.title">${t("verification.title")}</h2>
        <p id="verification-device"></p>
      </div>
    </header>
    <div class="verification-card">
      <p id="verification-status" role="status"></p>
    <ul id="verification-emojis" data-i18n-aria-label="verification.emojisAria" aria-label="${t("verification.emojisAria")}" hidden></ul>
    <p id="verification-numbers" data-i18n-aria-label="verification.numbersAria" aria-label="${t("verification.numbersAria")}" hidden></p>
    <canvas id="verification-qr" role="img" data-i18n-aria-label="verification.qrAria" aria-label="${t("verification.qrAria")}" hidden></canvas>
    </div>
    <input id="verification-qr-file" type="file" accept="image/png,image/jpeg,image/webp" hidden>
    <div class="verification-actions">
      <button id="verification-accept" class="primary" type="button" data-i18n="verification.acceptRequest" hidden>${t("verification.acceptRequest")}</button>
      <button id="verification-start" class="primary" type="button" data-i18n="verification.compareKeys" hidden>${t("verification.compareKeys")}</button>
      <button id="verification-confirm" class="primary" type="button" data-i18n="verification.matches" hidden>${t("verification.matches")}</button>
      <button id="verification-mismatch" class="danger" type="button" data-i18n="verification.mismatch" hidden>${t("verification.mismatch")}</button>
      <button id="verification-qr-show" type="button" data-i18n="verification.showQr" hidden>${t("verification.showQr")}</button>
      <button id="verification-qr-read" type="button" data-i18n="verification.readQr" hidden>${t("verification.readQr")}</button>
      <button id="verification-qr-paste" type="button" data-i18n="verification.pasteQr" hidden>${t("verification.pasteQr")}</button>
      <button id="verification-qr-confirm" class="primary" type="button" data-i18n="verification.confirmScan" hidden>${t("verification.confirmScan")}</button>
      <button id="verification-close" type="button" data-i18n="common.cancel">${t("common.cancel")}</button>
    </div>
  </dialog>`;
}

export function bindDeviceVerification(connector: MatrixConnector, platform: Pick<Platform, "readClipboardImage">, signal?: AbortSignal, onVerified?: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>("#device-verification")!;
  const find = <T extends HTMLElement>(id: string) => dialog.querySelector<T>("#" + id)!;
  const device = find("verification-device");
  const status = find("verification-status");
  const emojis = find("verification-emojis");
  const numbers = find("verification-numbers");
  const accept = find<HTMLButtonElement>("verification-accept");
  const compare = find<HTMLButtonElement>("verification-start");
  const confirm = find<HTMLButtonElement>("verification-confirm");
  const mismatch = find<HTMLButtonElement>("verification-mismatch");
  const canvas = find<HTMLCanvasElement>("verification-qr");
  const file = find<HTMLInputElement>("verification-qr-file");
  const showCode = find<HTMLButtonElement>("verification-qr-show");
  const readCode = find<HTMLButtonElement>("verification-qr-read");
  const confirmScan = find<HTMLButtonElement>("verification-qr-confirm");
  const pasteCode = find<HTMLButtonElement>("verification-qr-paste");
  const close = find<HTMLButtonElement>("verification-close");
  let active: VerificationRequest | undefined;
  let verifier: Verifier | undefined;
  let sas: ShowSasCallbacks | null = null;
  let qr: ShowQrCodeCallbacks | null = null;
  let usingQr = false;
  let sending = false;
  let confirmed = false;
  let finished = false;

  const detach = () => {
    active?.off(VerificationRequestEvent.Change, refresh);
    verifier?.off(VerifierEvent.ShowSas, showSas);
    verifier?.off(VerifierEvent.ShowReciprocateQr, showScan);
    active = verifier = undefined;
    sas = null;
    qr = null;
  };

  function clearCode() {
    canvas.hidden = true;
    canvas.width = canvas.height = 0;
    file.value = "";
  }

  function showScan(value: ShowQrCodeCallbacks) {
    qr = value;
    usingQr = true;
    status.textContent = t("verification.scannedByPeer");
    confirmScan.hidden = confirmed;
  }

  function showSas(value: ShowSasCallbacks) {
    sas = value;
    status.textContent = t("verification.comparePrompt");
    const symbols = value.sas.emoji ?? [];
    emojis.replaceChildren(...symbols.map(([mark, name]) => {
      const item = document.createElement("li");
      item.textContent = mark + " " + name;
      return item;
    }));
    emojis.hidden = !symbols.length;
    numbers.textContent = value.sas.decimal?.join(" · ") ?? "";
    numbers.hidden = !value.sas.decimal;
    confirm.hidden = mismatch.hidden = confirmed;
  }

  function finish(message: string) {
    finished = true;
    accept.hidden = compare.hidden = confirm.hidden = mismatch.hidden = emojis.hidden = numbers.hidden = true;
    showCode.hidden = readCode.hidden = pasteCode.hidden = confirmScan.hidden = true;
    clearCode();
    status.textContent = message;
    close.textContent = t("common.close");
    detach();
  }

  function refresh() {
    const request = active;
    if (!request) return;
    if (request.phase === VerificationPhase.Done) {
      finish(usingQr ? t("verification.finishedQr") : t("verification.finishedSas"));
      onVerified?.();
      return;
    }
    if (request.phase === VerificationPhase.Cancelled) {
      finish(request.cancellationCode === "m.timeout" ? t("verification.timedOut") :
        request.cancellationCode === "m.mismatched_sas" ? t("verification.mismatched") : t("verification.cancelled"));
      return;
    }
    device.textContent = request.otherDeviceId ? t("verification.deviceLabel", { id: request.otherDeviceId }) : t("verification.otherSession");
    accept.hidden = request.initiatedByMe || request.phase !== VerificationPhase.Requested;
    // Either side may start the emoji comparison once the request is ready (Element, for example,
    // shows its QR code and waits when it asked for verification).
    compare.hidden = request.phase !== VerificationPhase.Ready || !request.otherPartySupportsMethod(VerificationMethod.Sas);
    const canCompare = request.phase === VerificationPhase.Ready && request.otherPartySupportsMethod(VerificationMethod.Sas);
    const ready = request.phase === VerificationPhase.Ready;
    showCode.hidden = !ready || !request.otherPartySupportsMethod(VerificationMethod.ScanQrCode);
    readCode.hidden = !ready || !request.otherPartySupportsMethod(VerificationMethod.ShowQrCode);
    pasteCode.hidden = readCode.hidden || !platform.readClipboardImage;
    compare.disabled = !canCompare || sending;
    if (!ready) clearCode();
    if (request.phase === VerificationPhase.Started && request.chosenMethod === VerificationMethod.Reciprocate) usingQr = true;
    if (!sas && !qr && canvas.hidden) {
      if (ready) {
        status.textContent = canCompare || !showCode.hidden || !readCode.hidden ?
          t("verification.accepted") : t("verification.noCommonMethod");
      } else if (request.phase === VerificationPhase.Started) {
        status.textContent = usingQr ? t("verification.waitingForPeerScanConfirm") : t("verification.preparingSas");
      } else {
        status.textContent = request.initiatedByMe ? t("verification.waitingForPeer") : t("verification.peerWantsCompare");
      }
    }
    const running = request.verifier;
    if (request.phase === VerificationPhase.Started && running && !verifier) {
      verifier = running;
      running.on(VerifierEvent.ShowSas, showSas);
      running.on(VerifierEvent.ShowReciprocateQr, showScan);
      const current = running.getShowSasCallbacks();
      if (current) showSas(current);
      const scan = running.getReciprocateQrCodeCallbacks();
      if (scan) showScan(scan);
      void running.verify().catch(() => {
        if (active === request) {
          refresh();
          if (active === request) finish(t("verification.failed"));
        }
      });
    }
  }

  function open() {
    finished = confirmed = usingQr = false;
    accept.hidden = compare.hidden = confirm.hidden = mismatch.hidden = emojis.hidden = numbers.hidden = true;
    showCode.hidden = readCode.hidden = pasteCode.hidden = confirmScan.hidden = true;
    clearCode();
    close.textContent = t("common.cancel");
    dialog.showModal();
  }

  function watch(request: VerificationRequest) {
    active = request;
    request.on(VerificationRequestEvent.Change, refresh);
    refresh();
  }

  async function act(operation: () => Promise<unknown>) {
    sending = true;
    accept.disabled = compare.disabled = confirm.disabled = mismatch.disabled = close.disabled = true;
    showCode.disabled = readCode.disabled = pasteCode.disabled = confirmScan.disabled = true;
    try {
      await operation();
    } catch {
      status.textContent = t("verification.actionFailed");
    } finally {
      sending = false;
      accept.disabled = confirm.disabled = mismatch.disabled = close.disabled = false;
      showCode.disabled = readCode.disabled = pasteCode.disabled = confirmScan.disabled = false;
      compare.disabled = active?.phase !== VerificationPhase.Ready || !active.otherPartySupportsMethod(VerificationMethod.Sas);
    }
  }

  accept.onclick = () => { if (active) void act(() => active!.accept()); };
  compare.onclick = () => { if (active) void act(() => active!.startVerification(VerificationMethod.Sas)); };
  confirm.onclick = () => {
    if (!sas) return;
    const value = sas;
    void act(async () => {
      await value.confirm();
      if (finished) return;
      confirmed = confirm.hidden = mismatch.hidden = true;
      status.textContent = t("verification.waitOtherConfirm");
    });
  };
  mismatch.onclick = () => sas?.mismatch();
  showCode.onclick = () => {
    const request = active;
    if (!request || request.phase !== VerificationPhase.Ready) return;
    void act(async () => {
      const data = await request.generateQRCode();
      if (active !== request || request.phase !== VerificationPhase.Ready) return;
      if (!data) {
        status.textContent = t("verification.qrMissingIdentity");
        return;
      }
      await drawVerificationCode(canvas, data);
      if (active !== request || request.phase !== VerificationPhase.Ready) {
        clearCode();
        return;
      }
      canvas.hidden = false;
      status.textContent = t("verification.scanThisQr");
    });
  };
  readCode.onclick = () => file.click();
  readCode.title = t("verification.readQrPasteHint");
  file.onchange = () => {
    const image = file.files?.[0];
    file.value = "";
    scanImage(image);
  };
  // A screenshot of the other device's code needs no file: the button or Ctrl+V take it from the clipboard.
  pasteCode.onclick = () => {
    void platform.readClipboardImage!().catch(() => null).then((png) => {
      if (png) scanImage(new File([new Uint8Array(png)], "clipboard.png", { type: "image/png" }));
      else if (active && !pasteCode.hidden) status.textContent = t("verification.clipboardEmpty");
    });
  };
  document.addEventListener("paste", (event) => {
    if (!dialog.open || !dialog.isConnected) return;
    const image = Array.from(event.clipboardData?.files ?? []).find((item) => item.type.startsWith("image/"));
    if (!image || readCode.hidden) return;
    event.preventDefault();
    scanImage(image);
  }, { signal });
  function scanImage(image: File | undefined) {
    const request = active;
    if (!image || !request || request.phase !== VerificationPhase.Ready) return;
    void act(async () => {
      try {
        const bytes = await readVerificationCode(image);
        if (active === request && request.phase === VerificationPhase.Ready) await request.scanQRCode(bytes);
      } catch {
        if (active === request && request.phase === VerificationPhase.Ready) {
          status.textContent = t("verification.invalidQrImage");
        }
      }
    });
  }
  confirmScan.onclick = () => {
    if (!qr) return;
    confirmed = confirmScan.hidden = true;
    qr.confirm();
    if (!finished) status.textContent = t("verification.waitQrFinish");
  };
  close.onclick = () => {
    if (finished || !active) { dialog.close(); return; }
    if (!sending) {
      void act(() => active!.cancel().catch(() => {})).finally(() => {
        if (dialog.open) dialog.close();
      });
    }
  };
  dialog.oncancel = (event) => {
    event.preventDefault();
    close.click();
  };
  connector.onDeviceVerification((request) => {
    if (dialog.open || !request.pending) return;
    open();
    watch(request);
  });

  return (id: string) => {
    if (dialog.open) return;
    device.textContent = t("verification.deviceLabel", { id });
    status.textContent = t("verification.sendingRequest");
    open();
    void act(async () => {
      try { watch(await connector.requestDeviceVerification(id)); }
      catch { finish(t("verification.requestFailed")); }
    });
  };
}
