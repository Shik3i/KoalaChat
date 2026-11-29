import type { MatrixConnector } from "./matrix";

export function bindRecoverySettings(connector: MatrixConnector) {
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const get = <T extends HTMLElement>(id: string) => dialog.querySelector<T>("#" + id)!;
  const status = get("recovery-status");
  const generate = get<HTMLButtonElement>("recovery-generate");
  const activate = get<HTMLFormElement>("recovery-activate");
  const generated = get<HTMLInputElement>("recovery-generated");
  const show = get<HTMLButtonElement>("recovery-show");
  const saved = get<HTMLInputElement>("recovery-saved");
  const restore = get<HTMLFormElement>("recovery-restore");
  const input = get<HTMLInputElement>("recovery-input");
  const refreshButton = get<HTMLButtonElement>("recovery-refresh");
  const action = restore.querySelector("button")!;
  const activateButton = activate.querySelector("button")!;
  let revision = 0;
  let busy = false;
  let resume = false;

  function clear() {
    ++revision;
    generated.value = input.value = "";
    generated.type = "password";
    show.textContent = "Schlüssel anzeigen";
    show.setAttribute("aria-pressed", "false");
    saved.checked = false;
    activate.hidden = true;
  }

  async function refresh() {
    if (busy) return;
    clear();
    const current = revision;
    generate.hidden = restore.hidden = true;
    status.textContent = "Schlüsselsicherung wird geprüft …";
    try {
      const { defaultKey, backupVersion, localIdentity } = await connector.recoveryStatus();
      if (current !== revision) return;
      resume = Boolean(defaultKey && !backupVersion && localIdentity);
      generate.hidden = Boolean(defaultKey || backupVersion || !localIdentity);
      restore.hidden = !(defaultKey && (backupVersion || resume));
      action.textContent = resume ? "Sicherung fertig einrichten" : "Sicherung wiederherstellen";
      if (defaultKey && backupVersion) status.textContent = "Eine Schlüsselsicherung ist vorhanden.";
      else if (resume) status.textContent = "Der Schlüsselspeicher ist eingerichtet. Die Sicherung kann mit dem vorhandenen Schlüssel fortgesetzt werden.";
      else if (backupVersion || defaultKey) status.textContent = "Die vorhandene Sicherung ist für diesen Vorgang unvollständig.";
      else status.textContent = localIdentity ? "Für dieses Konto ist noch keine Schlüsselsicherung eingerichtet." :
        "Richte zuerst unter Geräte eine Kontoidentität ein oder verifiziere diese Sitzung.";
    } catch {
      if (current === revision) status.textContent = "Der Sicherungsstatus konnte nicht geladen werden.";
    }
  }

  async function run(operation: () => Promise<void>, failure: string) {
    if (busy) return;
    busy = true;
    generate.disabled = input.disabled = action.disabled = activateButton.disabled = refreshButton.disabled = true;
    try {
      await operation();
    } catch {
      status.textContent = failure;
    } finally {
      busy = false;
      generate.disabled = input.disabled = action.disabled = activateButton.disabled = refreshButton.disabled = false;
    }
  }

  generate.onclick = () => {
    const current = revision;
    void run(async () => {
      const key = await connector.generateRecoveryKey();
      if (current !== revision || !dialog.open) return;
      generated.value = key;
      generate.hidden = false;
      activate.hidden = false;
      status.textContent = "Sichere den Wiederherstellungsschlüssel, bevor du die Sicherung aktivierst.";
    }, "Der Wiederherstellungsschlüssel konnte nicht erzeugt werden.");
  };
  activate.onsubmit = (event) => {
    event.preventDefault();
    const key = generated.value;
    if (!key || !saved.checked) return;
    void run(async () => {
      status.textContent = "Schlüsselsicherung wird aktiviert …";
      await connector.setupRecovery(key, false);
      clear();
      generate.hidden = true;
      restore.hidden = false;
      resume = false;
      action.textContent = "Sicherung wiederherstellen";
      status.textContent = "Schlüsselsicherung wurde aktiviert.";
    }, "Aktivierung fehlgeschlagen. Lade den Status erneut, um die Einrichtung fortzusetzen.");
  };
  restore.onsubmit = (event) => {
    event.preventDefault();
    const key = input.value;
    input.value = "";
    void run(async () => {
      status.textContent = resume ? "Schlüsselsicherung wird aktiviert …" : "Schlüsselsicherung wird wiederhergestellt …";
      if (resume) {
        await connector.setupRecovery(key, true);
        resume = false;
        action.textContent = "Sicherung wiederherstellen";
        status.textContent = "Schlüsselsicherung wurde aktiviert.";
      } else {
        const { imported, total } = await connector.restoreRecovery(key);
        status.textContent = `Identität wiederhergestellt. ${imported} von ${total} Raumschlüsseln importiert.`;
      }
    }, "Wiederherstellung fehlgeschlagen. Schlüssel und Verbindung prüfen.");
  };
  refreshButton.onclick = () => void refresh();
  show.onclick = () => {
    const visible = generated.type === "password";
    generated.type = visible ? "text" : "password";
    show.textContent = visible ? "Schlüssel verbergen" : "Schlüssel anzeigen";
    show.setAttribute("aria-pressed", String(visible));
  };
  dialog.addEventListener("close", clear);
  for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-settings-page]")) {
    if (button.dataset.settingsPage !== "recovery") button.addEventListener("click", clear);
  }
  return () => void refresh();
}
