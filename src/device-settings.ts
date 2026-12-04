import { bindDeviceIdentity } from "./device-identity";
import { compareText, formatDateTime, t } from "./i18n";
import { confirmAction } from "./confirm-dialog";
import type { MatrixConnector } from "./matrix";

export function bindDeviceSettings(connector: MatrixConnector, currentDevice: string, startVerification: (id: string) => void) {
  const list = document.querySelector<HTMLUListElement>("#device-list")!;
  const status = document.querySelector<HTMLElement>("#device-status")!;
  const refreshButton = document.querySelector<HTMLButtonElement>("#refresh-devices")!;
  const refreshIdentity = bindDeviceIdentity(connector);
  let request = 0;

  async function refresh() {
    const currentRequest = ++request;
    refreshButton.disabled = true;
    status.textContent = t("devices.loading");
    const loading = status.textContent;
    try {
      const devices = await connector.devices();
      if (request !== currentRequest) return;
      // A revocation waiting for the password keeps its row, form and message.
      if (list.querySelector("form.revocation-form:not([hidden])")) return;
      devices.sort((a, b) => Number(b.id === currentDevice) - Number(a.id === currentDevice) ||
        (b.seen ?? 0) - (a.seen ?? 0) || compareText(a.id, b.id));
      list.replaceChildren(...devices.map(deviceRow));
      if (status.textContent === loading) status.textContent = devices.length ? "" : t("devices.noneReported");
    } catch {
      if (request === currentRequest && status.textContent === loading) status.textContent = t("devices.loadFailed");
    } finally {
      if (request === currentRequest) refreshButton.disabled = false;
    }
  }

  function deviceRow(device: Awaited<ReturnType<MatrixConnector["devices"]>>[number]) {
    const item = document.createElement("li");
    item.dataset.deviceId = device.id;
    const heading = document.createElement("strong");
    heading.textContent = device.id === currentDevice ? t("devices.currentDevice") : t("devices.otherSession");
    const details = document.createElement("span");
    const trust = device.verified === undefined ? t("devices.trustUnknown") :
      device.verified ? t("devices.trustVerified") : t("devices.trustUnverified");
    details.textContent = device.id + " · " + trust;
    if (device.signedByOwner) details.textContent += t("devices.signedByOwner");
    const seen = device.seen ? new Date(device.seen) : undefined;
    if (seen && Number.isFinite(seen.getTime())) {
      details.textContent += t("devices.lastSeen", { date: formatDateTime(seen, { dateStyle: "medium", timeStyle: "short" }) });
    }
    const form = document.createElement("form");
    const name = document.createElement("input");
    name.value = device.name;
    name.required = true;
    name.maxLength = 128;
    name.setAttribute("aria-label", t("devices.deviceNameAria"));
    const submit = document.createElement("button");
    submit.textContent = t("devices.saveName");
    form.append(name, submit);
    form.onsubmit = async (event) => {
      event.preventDefault();
      name.disabled = submit.disabled = true;
      try {
        await connector.renameDevice(device.id, name.value);
        name.value = name.value.trim();
        status.textContent = t("devices.nameSaved");
      } catch {
        status.textContent = t("devices.nameSaveFailed");
      } finally {
        name.disabled = submit.disabled = false;
      }
    };
    item.append(heading, details, form);
    if (device.id !== currentDevice) {
      const verify = document.createElement("button");
      verify.type = "button";
      verify.textContent = t("devices.verifyDevice");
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
    revoke.textContent = t("devices.revokeSession");
    const form = document.createElement("form");
    form.className = "revocation-form";
    form.hidden = true;
    const password = document.createElement("input");
    password.type = "password";
    password.autocomplete = "current-password";
    password.required = true;
    password.setAttribute("aria-label", t("devices.confirmPasswordAria"));
    const submit = document.createElement("button");
    submit.textContent = t("devices.confirmRevokeBtn");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = t("devices.cancelConfirmBtn");
    form.append(password, submit, cancel);
    item.append(revoke, form);
    let session: string | undefined;

    async function revokeSession(authentication?: { session: string; password: string }) {
      revoke.disabled = password.disabled = submit.disabled = cancel.disabled = true;
      try {
        const result = await connector.revokeDevice(id, authentication);
        if (result.revoked) {
          item.remove();
          status.textContent = t("devices.revoked");
          refreshButton.focus();
          return;
        }
        if ("external" in result) {
          status.textContent = t("devices.revokeInBrowser");
          return;
        }
        session = result.session;
        form.hidden = false;
        status.textContent = authentication ? t("devices.wrongPassword") : t("devices.passwordRequired");
      } catch {
        status.textContent = t("devices.revokeFailed");
      } finally {
        revoke.disabled = password.disabled = submit.disabled = cancel.disabled = false;
        if (!form.hidden && item.isConnected) password.focus();
      }
    }

    revoke.onclick = () => {
      void confirmAction(t("devices.confirmRevoke", { name: name || id }), { confirmLabel: t("devices.revokeSession"), danger: true })
        .then((confirmed) => { if (confirmed) void revokeSession(); });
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
