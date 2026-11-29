import type { MatrixConnector } from "./matrix";
import { bindDeviceIdentity } from "./device-identity";

const lastSeenFormat = new Intl.DateTimeFormat("de", { dateStyle: "medium", timeStyle: "short" });

export function bindDeviceSettings(connector: MatrixConnector, currentDevice: string, startVerification: (id: string) => void) {
  const list = document.querySelector<HTMLUListElement>("#device-list")!;
  const status = document.querySelector<HTMLElement>("#device-status")!;
  const refreshButton = document.querySelector<HTMLButtonElement>("#refresh-devices")!;
  const refreshIdentity = bindDeviceIdentity(connector);
  let request = 0;

  async function refresh() {
    const currentRequest = ++request;
    refreshButton.disabled = true;
    status.textContent = "Geräte werden geladen …";
    try {
      const devices = await connector.devices();
      if (request !== currentRequest) return;
      devices.sort((a, b) => Number(b.id === currentDevice) - Number(a.id === currentDevice) ||
        (b.seen ?? 0) - (a.seen ?? 0) || a.id.localeCompare(b.id));
      list.replaceChildren(...devices.map(deviceRow));
      status.textContent = devices.length ? "" : "Der Homeserver meldet keine Geräte.";
    } catch {
      if (request === currentRequest) status.textContent = "Geräte konnten nicht geladen werden.";
    } finally {
      if (request === currentRequest) refreshButton.disabled = false;
    }
  }

  function deviceRow(device: Awaited<ReturnType<MatrixConnector["devices"]>>[number]) {
    const item = document.createElement("li");
    item.dataset.deviceId = device.id;
    const heading = document.createElement("strong");
    heading.textContent = device.id === currentDevice ? "Dieses Gerät" : "Weitere Sitzung";
    const details = document.createElement("span");
    const trust = device.verified === undefined ? "Vertrauensstatus unbekannt" : device.verified ? "Verifiziert" : "Unverifiziert";
    details.textContent = device.id + " · " + trust;
    if (device.signedByOwner) details.textContent += " · Vom Konto signiert";
    const seen = device.seen ? new Date(device.seen) : undefined;
    if (seen && Number.isFinite(seen.getTime())) details.textContent += " · Zuletzt aktiv " + lastSeenFormat.format(seen);
    const form = document.createElement("form");
    const name = document.createElement("input");
    name.value = device.name;
    name.required = true;
    name.maxLength = 128;
    name.setAttribute("aria-label", "Gerätename");
    const submit = document.createElement("button");
    submit.textContent = "Name speichern";
    form.append(name, submit);
    form.onsubmit = async (event) => {
      event.preventDefault();
      name.disabled = submit.disabled = true;
      try {
        await connector.renameDevice(device.id, name.value);
        name.value = name.value.trim();
        status.textContent = "Gerätename gespeichert.";
      } catch {
        status.textContent = "Gerätename konnte nicht gespeichert werden.";
      } finally {
        name.disabled = submit.disabled = false;
      }
    };
    item.append(heading, details, form);
    if (device.id !== currentDevice) {
      const verify = document.createElement("button");
      verify.type = "button";
      verify.textContent = "Gerät verifizieren";
      verify.onclick = () => startVerification(device.id);
      item.append(verify);
      bindRevocation(item, device.id, device.name);
    }
    return item;
  }

  function bindRevocation(item: HTMLLIElement, id: string, name: string) {
    const revoke = document.createElement("button");
    revoke.type = "button";
    revoke.className = "danger";
    revoke.textContent = "Sitzung widerrufen";
    const form = document.createElement("form");
    form.hidden = true;
    const password = document.createElement("input");
    password.type = "password";
    password.autocomplete = "current-password";
    password.required = true;
    password.setAttribute("aria-label", "Passwort zur Bestätigung");
    const submit = document.createElement("button");
    submit.textContent = "Widerruf bestätigen";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Bestätigung abbrechen";
    form.append(password, submit, cancel);
    item.append(revoke, form);
    let session: string | undefined;

    async function revokeSession(authentication?: { session: string; password: string }) {
      revoke.disabled = password.disabled = submit.disabled = cancel.disabled = true;
      try {
        const result = await connector.revokeDevice(id, authentication);
        if (result.revoked) {
          item.remove();
          status.textContent = "Sitzung widerrufen.";
          refreshButton.focus();
          return;
        }
        session = result.session;
        form.hidden = false;
        status.textContent = authentication ? "Bestätigung fehlgeschlagen. Passwort prüfen." : "Der Homeserver verlangt dein Passwort.";
      } catch {
        status.textContent = "Sitzung konnte nicht widerrufen werden. Verbindung oder Anmeldemethode prüfen.";
      } finally {
        revoke.disabled = password.disabled = submit.disabled = cancel.disabled = false;
        if (!form.hidden && item.isConnected) password.focus();
      }
    }

    revoke.onclick = () => {
      if (window.confirm(`Die Sitzung „${name || id}“ widerrufen?`)) void revokeSession();
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!session) return;
      const value = password.value;
      password.value = "";
      void revokeSession({ session, password: value });
    };
    cancel.onclick = () => {
      session = undefined;
      password.value = "";
      form.hidden = true;
      status.textContent = "";
      revoke.focus();
    };
  }

  const refreshAll = () => {
    void refresh();
    void refreshIdentity();
  };
  refreshButton.onclick = refreshAll;
  return refreshAll;
}
