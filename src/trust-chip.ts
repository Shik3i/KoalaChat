import type { ToastKind } from "./toast";
import { formatDateTime, t } from "./i18n";
import type { MatrixConnector } from "./matrix";

/**
 * Device trust as one status chip in the chat header with a popover (redesign task 4). Replaces the
 * banners "#device-trust-notice" and "#unverified-mode-warning".
 *
 * "Jetzt bestätigen" starts verification right there: a request to another own device (QR/SAS dialog
 * from device-verification.ts) or the recovery key. Settings are only the fallback.
 */

export type TrustState = "unverified" | "verifying" | "verified" | "identity" | "unverified-mode" | "unknown";

export type TrustInput = {
  /** This device still needs cross-signing. */
  needsVerification: boolean;
  /** Whose account identity changed in the open room, if any. */
  changedIdentity?: string;
  /** The owner allowed sharing keys with unverified devices. */
  unverifiedMode: boolean;
  /** Connector known and its device status checked. */
  known: boolean;
};

export type TrustChipDeps = {
  /** Ends the document-wide listener when the workspace session ends. */
  signal?: AbortSignal;
  connector: () => MatrixConnector;
  currentDevice: () => string;
  startVerification: (deviceId: string) => void;
  openDeviceSettings: () => void;
  restoreStrict: () => Promise<void>;
  status: (message: string, kind?: ToastKind) => void;
};

const shield = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 5 6v5c0 4.4 3 8.3 7 10 4-1.7 7-5.6 7-10V6l-7-3Z"/><path class="trust-mark" d="M12 8v4m0 3.5h.01"/></svg>';
const shieldCheck = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 5 6v5c0 4.4 3 8.3 7 10 4-1.7 7-5.6 7-10V6l-7-3Z"/><path d="m9 12 2.2 2.2L15.5 10"/></svg>';
const spinner = '<svg class="trust-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 4a8 8 0 1 1-8 8"/></svg>';

export function stateFor(input: TrustInput, verifying: boolean): TrustState {
  if (!input.known) return "unknown";
  if (input.changedIdentity) return "identity";
  if (verifying && input.needsVerification) return "verifying";
  if (input.needsVerification) return "unverified";
  if (input.unverifiedMode) return "unverified-mode";
  return "verified";
}

export function createTrustChip(deps: TrustChipDeps) {
  const chip = document.getElementById("trust-chip") as HTMLButtonElement;
  const popover = document.getElementById("trust-popover")!;
  let input: TrustInput = { needsVerification: false, unverifiedMode: false, known: false };
  let verifying = false;
  let snoozed = false;
  let rendered = "";
  let step: "intro" | "methods" = "intro";

  const title = () => document.getElementById("trust-popover-title")!;
  const text = () => document.getElementById("trust-popover-text")!;
  const body = () => document.getElementById("trust-popover-body")!;

  function render() {
    const state = stateFor(input, verifying);
    chip.dataset.trust = state;
    chip.dataset.snoozed = String(snoozed);
    chip.hidden = state === "unknown";
    // The "allow unverified devices" mode stays visible even while another state takes the chip.
    chip.dataset.unverifiedMode = String(input.unverifiedMode);
    chip.title = state === "identity" ? t("sidebar.deviceTrustIdentityChanged", { user: input.changedIdentity ?? "" }) :
      state === "unverified" || state === "verifying" ? t("sidebar.deviceTrustNeedsVerify") :
      input.unverifiedMode ? t("chat.unverifiedWarningTitle") : t("trust.verifiedTitle");
    const labels: Record<TrustState, string> = {
      unverified: t("trust.chipUnverified"), verifying: t("trust.chipVerifying"), verified: t("trust.chipVerified"),
      identity: t("trust.chipIdentity"), "unverified-mode": t("trust.chipUnverifiedMode"), unknown: "",
    };
    const chipKey = JSON.stringify([state, labels[state]]);
    // The method list keeps its form (and a running recovery) while the chip switches to "verifying".
    const methods = step === "methods" && (state === "unverified" || state === "verifying");
    const popoverKey = methods ? "methods" : JSON.stringify([state, input.changedIdentity, input.unverifiedMode]);
    if (popoverKey !== rendered) {
      rendered = popoverKey;
      renderPopover(state);
    }
    renderDeviceCard();
    if (chip.dataset.rendered === chipKey) return;
    chip.dataset.rendered = chipKey;
    chip.innerHTML = (state === "verified" ? shieldCheck : state === "verifying" ? spinner : shield) +
      `<span class="trust-label"></span><svg class="trust-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>`;
    chip.querySelector(".trust-label")!.textContent = labels[state];
    chip.setAttribute("aria-label", labels[state]);
  }

  /** "This device" card in Settings → Security & devices: the own device only, not other people's identities. */
  function renderDeviceCard() {
    const card = document.getElementById("this-device-card");
    if (!card) return;
    const own: TrustState = !input.known ? "unknown" : input.needsVerification ? verifying ? "verifying" : "unverified" : "verified";
    card.dataset.trust = own;
    const pill = document.getElementById("this-device-state")!;
    pill.dataset.trust = own;
    pill.textContent = own === "unknown" ? t("settings.thisDeviceChecking") :
      own === "verified" ? t("settings.thisDeviceVerified") : own === "verifying" ? t("trust.chipVerifying") : t("settings.thisDeviceUnverified");
    document.getElementById("this-device-text")!.textContent = own === "verified" ? t("trust.verifiedText") :
      own === "verifying" ? t("trust.verifyingText") : own === "unverified" ? t("trust.unverifiedText") : "";
    const id = deps.currentDevice();
    document.getElementById("this-device-id")!.textContent = id ? t("settings.thisDeviceId", { id }) : "";
    document.getElementById("this-device-verify")!.hidden = own !== "unverified";
  }

  function action(label: string, kind: "primary" | "ghost" | "plain", run: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `trust-action ${kind}`;
    button.textContent = label;
    button.onclick = run;
    return button;
  }

  function renderPopover(state: TrustState) {
    const actions: HTMLElement[] = [];
    if (state === "identity") {
      title().textContent = t("trust.identityTitle");
      text().textContent = t("sidebar.deviceTrustIdentityChanged", { user: input.changedIdentity ?? "" });
      actions.push(action(t("trust.checkDevices"), "primary", () => { close(); deps.openDeviceSettings(); }));
    } else if (state === "unverified-mode") {
      title().textContent = t("chat.unverifiedWarningTitle");
      text().textContent = t("chat.unverifiedWarningText");
      actions.push(action(t("chat.restoreStrictDevices"), "primary", () => { void deps.restoreStrict().then(close); }));
    } else if (state === "verified") {
      title().textContent = t("trust.verifiedTitle");
      text().textContent = t("trust.verifiedText");
      actions.push(action(t("trust.manageDevices"), "plain", () => { close(); deps.openDeviceSettings(); }));
    } else if (step === "methods") {
      title().textContent = t("trust.methodsTitle");
      text().textContent = t("trust.methodsText");
      body().replaceChildren(methodList());
      return;
    } else {
      title().textContent = t("trust.unverifiedTitle");
      text().textContent = state === "verifying" ? t("trust.verifyingText") : t("trust.unverifiedText");
      if (state !== "verifying") {
        actions.push(
          action(t("trust.verifyNow"), "primary", () => { step = "methods"; rendered = ""; render(); }),
          action(t("trust.remindLater"), "ghost", () => { snoozed = true; close(); render(); }),
        );
      }
    }
    const row = document.createElement("div");
    row.className = "trust-actions";
    row.append(...actions);
    body().replaceChildren(row);
    if (input.unverifiedMode && state !== "unverified-mode") {
      const note = document.createElement("div");
      note.className = "trust-mode-note";
      const strong = document.createElement("strong");
      strong.textContent = t("chat.unverifiedWarningTitle");
      note.append(strong, action(t("chat.restoreStrictDevices"), "plain", () => { void deps.restoreStrict().then(close); }));
      body().append(note);
    }
  }

  /** The two direct ways: another own device (QR/SAS) or the recovery key. */
  function methodList() {
    const wrap = document.createElement("div");
    wrap.className = "trust-methods";
    const devices = document.createElement("div");
    devices.className = "trust-devices";
    devices.textContent = t("trust.loadingDevices");
    void deps.connector().devices().then((list) => {
      // The device you just used comes first; long-forgotten sessions stay behind one click.
      const others = list.filter((device) => device.id !== deps.currentDevice())
        .sort((a, b) => (b.seen ?? 0) - (a.seen ?? 0));
      const rowFor = (device: (typeof others)[number]) => {
        const row = document.createElement("div");
        row.className = "trust-device";
        const label = document.createElement("span");
        const name = document.createElement("strong");
        name.textContent = device.name || device.id;
        const detail = document.createElement("small");
        detail.textContent = (device.seen ? t("trust.deviceActive", { date: formatDateTime(device.seen, { dateStyle: "medium", timeStyle: "short" }) }) : t("trust.deviceNeverSeen")) +
          " · " + device.id;
        label.append(name, detail);
        row.append(label, action(t("trust.verifyWithDevice"), "plain", () => {
          verifying = true;
          close();
          render();
          deps.startVerification(device.id);
        }));
        return row;
      };
      const shown = others.slice(0, 3);
      const hidden = others.slice(3);
      const nodes: HTMLElement[] = shown.map(rowFor);
      if (hidden.length) {
        const more = action(t("trust.moreDevices", { count: hidden.length }), "ghost", () => {
          more.replaceWith(...hidden.map(rowFor));
        });
        nodes.push(more);
      }
      devices.replaceChildren(...(nodes.length ? nodes : [Object.assign(document.createElement("p"), { className: "trust-hint", textContent: t("trust.noOtherDevices") })]));
    }).catch(() => { devices.textContent = t("trust.devicesFailed"); });
    const form = document.createElement("form");
    form.className = "trust-recovery";
    const label = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = t("trust.recoveryLabel");
    const field = document.createElement("input");
    field.type = "password";
    field.autocomplete = "off";
    field.spellcheck = false;
    field.required = true;
    label.append(caption, field);
    const submit = action(t("trust.verifyWithKey"), "primary", () => {});
    submit.type = "submit";
    form.append(label, submit);
    form.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = field.disabled = true;
      submit.classList.add("busy");
      verifying = true;
      render();
      try {
        await deps.connector().restoreRecovery(field.value);
        field.value = "";
        deps.status(t("trust.restored"), "success");
        close();
      } catch (error) {
        verifying = false;
        deps.status(error instanceof Error ? error.message : t("trust.restoreFailed"), "error");
      } finally {
        submit.disabled = field.disabled = false;
        submit.classList.remove("busy");
        render();
      }
    };
    const back = action(t("trust.back"), "ghost", () => { step = "intro"; rendered = ""; render(); });
    const fallback = action(t("trust.openSettings"), "ghost", () => { close(); deps.openDeviceSettings(); });
    const foot = document.createElement("div");
    foot.className = "trust-actions";
    foot.append(back, fallback);
    wrap.append(devices, form, foot);
    return wrap;
  }

  function open() {
    if (chip.hidden) return;
    step = "intro";
    rendered = "";
    render();
    popover.hidden = false;
    chip.setAttribute("aria-expanded", "true");
    popover.querySelector<HTMLButtonElement>("button")?.focus();
  }

  function close() {
    if (popover.hidden) return;
    popover.hidden = true;
    chip.setAttribute("aria-expanded", "false");
    chip.focus({ preventScroll: true });
  }

  chip.onclick = () => (popover.hidden ? open() : close());
  // "Jetzt bestätigen" in settings goes straight to the methods (other device or recovery key).
  const cardVerify = document.getElementById("this-device-verify");
  if (cardVerify) cardVerify.onclick = () => {
    document.querySelector<HTMLDialogElement>("#settings")?.close();
    open();
    step = "methods";
    rendered = "";
    render();
    popover.querySelector<HTMLButtonElement>("button")?.focus();
  };
  // Closing the QR/SAS dialog ends "verifying"; a successful run flips needsVerification anyway.
  document.querySelector<HTMLDialogElement>("#device-verification")?.addEventListener("close", () => {
    verifying = false;
    render();
  }, { signal: deps.signal });
  popover.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  }, { signal: deps.signal });
  document.addEventListener("pointerdown", (event) => {
    if (!popover.hidden && event.target instanceof Node && !popover.contains(event.target) && !chip.contains(event.target)) close();
  }, { signal: deps.signal });

  return {
    update(next: TrustInput) {
      input = next;
      if (!next.needsVerification) verifying = false;
      render();
    },
    open,
    close,
  };
}

export type TrustChip = ReturnType<typeof createTrustChip>;
