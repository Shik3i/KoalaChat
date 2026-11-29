import { VerificationMethod } from "matrix-js-sdk/lib/types.js";
import {
  VerificationPhase, VerificationRequestEvent, VerifierEvent,
  type ShowSasCallbacks, type VerificationRequest, type Verifier,
} from "matrix-js-sdk/lib/crypto-api/index.js";
import type { MatrixConnector } from "./matrix";

export const verificationTemplate = `
  <dialog id="device-verification" aria-labelledby="verification-title">
    <h2 id="verification-title">Gerät verifizieren</h2>
    <p id="verification-device"></p>
    <p id="verification-status" role="status"></p>
    <ul id="verification-emojis" aria-label="Vergleichssymbole" hidden></ul>
    <p id="verification-numbers" aria-label="Vergleichszahlen" hidden></p>
    <div class="verification-actions">
      <button id="verification-accept" type="button" hidden>Anfrage annehmen</button>
      <button id="verification-start" type="button" hidden>Schlüssel vergleichen</button>
      <button id="verification-confirm" type="button" hidden>Stimmt überein</button>
      <button id="verification-mismatch" type="button" hidden>Stimmt nicht überein</button>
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
  const close = find<HTMLButtonElement>("verification-close");
  let active: VerificationRequest | undefined;
  let verifier: Verifier | undefined;
  let sas: ShowSasCallbacks | null = null;
  let sending = false;
  let confirmed = false;
  let finished = false;

  const detach = () => {
    active?.off(VerificationRequestEvent.Change, refresh);
    verifier?.off(VerifierEvent.ShowSas, showSas);
    active = verifier = undefined;
    sas = null;
  };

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
    status.textContent = message;
    close.textContent = "Schließen";
    detach();
  }

  function refresh() {
    const request = active;
    if (!request) return;
    if (request.phase === VerificationPhase.Done) {
      finish("Schlüsselvergleich abgeschlossen.");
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
    compare.disabled = !canCompare || sending;
    if (!sas) {
      if (request.phase === VerificationPhase.Ready) {
        status.textContent = canCompare ? "Anfrage angenommen." : "Das andere Gerät unterstützt keinen gemeinsamen Schlüsselvergleich.";
      } else if (request.phase === VerificationPhase.Started) {
        status.textContent = "Vergleichsdaten werden bereitgestellt …";
      } else {
        status.textContent = request.initiatedByMe ? "Warte auf das andere Gerät." : "Ein anderes Gerät möchte seine Schlüssel vergleichen.";
      }
    }
    const running = request.verifier;
    if (request.phase === VerificationPhase.Started && running && !verifier) {
      verifier = running;
      running.on(VerifierEvent.ShowSas, showSas);
      const current = running.getShowSasCallbacks();
      if (current) showSas(current);
      void running.verify().catch(() => {
        if (active === request) {
          refresh();
          if (active === request) finish("Schlüsselvergleich fehlgeschlagen.");
        }
      });
    }
  }

  function open() {
    finished = confirmed = false;
    accept.hidden = compare.hidden = confirm.hidden = mismatch.hidden = emojis.hidden = numbers.hidden = true;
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
    try {
      await operation();
    } catch {
      status.textContent = "Aktion fehlgeschlagen. Verbindung prüfen.";
    } finally {
      sending = false;
      accept.disabled = confirm.disabled = mismatch.disabled = close.disabled = false;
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
