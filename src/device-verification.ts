import { VerificationMethod } from "matrix-js-sdk/lib/types.js";
import {
  VerificationPhase, VerificationRequestEvent, VerifierEvent,
  type ShowQrCodeCallbacks, type ShowSasCallbacks, type VerificationRequest, type Verifier,
} from "matrix-js-sdk/lib/crypto-api/index.js";
import type { MatrixConnector } from "./matrix";
import { drawVerificationCode, readVerificationCode } from "./device-qr";

export const verificationTemplate = `
  <dialog id="device-verification" aria-labelledby="verification-title">
    <h2 id="verification-title">Gerät verifizieren</h2>
    <p id="verification-device"></p>
    <p id="verification-status" role="status"></p>
    <ul id="verification-emojis" aria-label="Vergleichssymbole" hidden></ul>
    <p id="verification-numbers" aria-label="Vergleichszahlen" hidden></p>
    <canvas id="verification-qr" role="img" aria-label="Matrix-Verifizierungscode" hidden></canvas>
    <input id="verification-qr-file" type="file" accept="image/png,image/jpeg,image/webp" hidden>
    <div class="verification-actions">
      <button id="verification-accept" type="button" hidden>Anfrage annehmen</button>
      <button id="verification-start" type="button" hidden>Schlüssel vergleichen</button>
      <button id="verification-confirm" type="button" hidden>Stimmt überein</button>
      <button id="verification-mismatch" type="button" hidden>Stimmt nicht überein</button>
      <button id="verification-qr-show" type="button" hidden>QR-Code anzeigen</button>
      <button id="verification-qr-read" type="button" hidden>QR-Bild auswählen</button>
      <button id="verification-qr-confirm" type="button" hidden>Scan bestätigen</button>
      <button id="verification-close" type="button">Abbrechen</button>
    </div>
  </dialog>`;

export function bindDeviceVerification(connector: MatrixConnector) {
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
    status.textContent = "Das andere Gerät hat den QR-Code gescannt. Bestätige den Scan auf diesem Gerät.";
    confirmScan.hidden = confirmed;
  }

  function showSas(value: ShowSasCallbacks) {
    sas = value;
    status.textContent = "Vergleiche die Symbole oder Zahlen auf beiden Geräten.";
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
    showCode.hidden = readCode.hidden = confirmScan.hidden = true;
    clearCode();
    status.textContent = message;
    close.textContent = "Schließen";
    detach();
  }

  function refresh() {
    const request = active;
    if (!request) return;
    if (request.phase === VerificationPhase.Done) {
      finish(usingQr ? "QR-Verifizierung abgeschlossen." : "Schlüsselvergleich abgeschlossen.");
      return;
    }
    if (request.phase === VerificationPhase.Cancelled) {
      finish(request.cancellationCode === "m.timeout" ? "Verifizierung abgelaufen." :
        request.cancellationCode === "m.mismatched_sas" ? "Die Vergleichsdaten stimmen nicht überein." : "Verifizierung abgebrochen.");
      return;
    }
    device.textContent = request.otherDeviceId ? "Gerät " + request.otherDeviceId : "Weitere Sitzung";
    accept.hidden = request.initiatedByMe || request.phase !== VerificationPhase.Requested;
    compare.hidden = request.phase !== VerificationPhase.Ready || !request.initiatedByMe;
    const canCompare = request.phase === VerificationPhase.Ready && request.otherPartySupportsMethod(VerificationMethod.Sas);
    const ready = request.phase === VerificationPhase.Ready;
    showCode.hidden = !ready || !request.otherPartySupportsMethod(VerificationMethod.ScanQrCode);
    readCode.hidden = !ready || !request.otherPartySupportsMethod(VerificationMethod.ShowQrCode);
    compare.disabled = !canCompare || sending;
    if (!ready) clearCode();
    if (request.phase === VerificationPhase.Started && request.chosenMethod === VerificationMethod.Reciprocate) usingQr = true;
    if (!sas && !qr && canvas.hidden) {
      if (ready) {
        status.textContent = canCompare || !showCode.hidden || !readCode.hidden ?
          "Anfrage angenommen." : "Das andere Gerät unterstützt keine gemeinsame Verifizierungsmethode.";
      } else if (request.phase === VerificationPhase.Started) {
        status.textContent = usingQr ? "Warte auf die Scan-Bestätigung des anderen Geräts." : "Vergleichsdaten werden bereitgestellt …";
      } else {
        status.textContent = request.initiatedByMe ? "Warte auf das andere Gerät." : "Ein anderes Gerät möchte seine Schlüssel vergleichen.";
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
          if (active === request) finish("Verifizierung fehlgeschlagen.");
        }
      });
    }
  }

  function open() {
    finished = confirmed = usingQr = false;
    accept.hidden = compare.hidden = confirm.hidden = mismatch.hidden = emojis.hidden = numbers.hidden = true;
    showCode.hidden = readCode.hidden = confirmScan.hidden = true;
    clearCode();
    close.textContent = "Abbrechen";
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
    showCode.disabled = readCode.disabled = confirmScan.disabled = true;
    try {
      await operation();
    } catch {
      status.textContent = "Aktion fehlgeschlagen. Verbindung prüfen.";
    } finally {
      sending = false;
      accept.disabled = confirm.disabled = mismatch.disabled = close.disabled = false;
      showCode.disabled = readCode.disabled = confirmScan.disabled = false;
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
      status.textContent = "Warte auf die Bestätigung des anderen Geräts.";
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
        status.textContent = "Für den QR-Code fehlen auf diesem Gerät Identitätsschlüssel. Der Symbolvergleich bleibt verfügbar.";
        return;
      }
      await drawVerificationCode(canvas, data);
      if (active !== request || request.phase !== VerificationPhase.Ready) {
        clearCode();
        return;
      }
      canvas.hidden = false;
      status.textContent = "Lies diesen QR-Code auf dem anderen Gerät ein.";
    });
  };
  readCode.onclick = () => file.click();
  file.onchange = () => {
    const image = file.files?.[0];
    file.value = "";
    const request = active;
    if (!image || !request || request.phase !== VerificationPhase.Ready) return;
    void act(async () => {
      try {
        const bytes = await readVerificationCode(image);
        if (active === request && request.phase === VerificationPhase.Ready) await request.scanQRCode(bytes);
      } catch {
        if (active === request && request.phase === VerificationPhase.Ready) {
          status.textContent = "Das Bild konnte nicht als QR-Code für diese Verifizierung verwendet werden.";
        }
      }
    });
  };
  confirmScan.onclick = () => {
    if (!qr) return;
    confirmed = confirmScan.hidden = true;
    qr.confirm();
    if (!finished) status.textContent = "Warte auf den Abschluss der QR-Verifizierung.";
  };
  close.onclick = () => {
    if (finished) dialog.close();
    else if (!sending && active) void act(() => active!.cancel());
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
    device.textContent = "Gerät " + id;
    status.textContent = "Verifizierungsanfrage wird gesendet …";
    open();
    void act(async () => {
      try { watch(await connector.requestDeviceVerification(id)); }
      catch { finish("Verifizierungsanfrage konnte nicht gesendet werden."); }
    });
  };
}
