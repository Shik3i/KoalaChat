import { t } from "./i18n";
import type { Session } from "./matrix";
import type { Platform, RegistrationReply } from "./platform";

/**
 * Guided account creation on homeservers that allow it, following the Matrix user-interactive
 * flow. Steps KoalaChat cannot show itself (such as a CAPTCHA) run on the homeserver's own page.
 */

type Flow = { stages: string[] };
type Policy = { name: string; url: string };

const native: Record<string, number> = {
  "m.login.dummy": 0, "m.login.terms": 1, "m.login.registration_token": 1,
  "org.matrix.msc3231.login.registration_token": 1, "m.login.email.identity": 3,
};
const isToken = (stage: string) => stage.endsWith("registration_token");

/** The flow with the fewest and simplest steps; unknown steps count as the most work. */
export function chooseFlow(flows: unknown): string[] | undefined {
  if (!Array.isArray(flows)) return;
  const valid = (flows as Flow[]).filter((flow) => Array.isArray(flow?.stages) && flow.stages.every((stage) => typeof stage === "string"));
  const effort = (flow: Flow) => flow.stages.reduce((total, stage) => total + (native[stage] ?? 5), 0);
  return valid.sort((a, b) => effort(a) - effort(b))[0]?.stages;
}

export function termsPolicies(params: unknown, language: string): Policy[] {
  const policies = (params as { "m.login.terms"?: { policies?: Record<string, Record<string, unknown>> } } | undefined)
    ?.["m.login.terms"]?.policies;
  return Object.values(policies ?? {}).flatMap((policy) => {
    const entry = (policy[language] ?? policy.en ?? Object.values(policy).find((value) => typeof value === "object")) as Partial<Policy> | undefined;
    return entry && typeof entry.name === "string" && typeof entry.url === "string" && /^https?:\/\//iu.test(entry.url)
      ? [{ name: entry.name, url: entry.url }] : [];
  });
}

export function registrationError(reply: Pick<RegistrationReply, "status" | "data">): string {
  const code = String(reply.data.errcode ?? "");
  if (code === "M_USER_IN_USE") return t("register.taken");
  if (code === "M_INVALID_USERNAME" || code === "M_EXCLUSIVE") return t("register.invalidName");
  if (code === "M_WEAK_PASSWORD" || code.startsWith("M_PASSWORD")) return t("register.weakPassword");
  if (code === "M_THREEPID_IN_USE") return t("register.emailTaken");
  if (code === "M_LIMIT_EXCEEDED" || reply.status === 429) return t("register.rateLimit");
  const detail = typeof reply.data.error === "string" ? reply.data.error.slice(0, 200) : "";
  return detail ? t("register.refused", { detail }) : t("register.failed");
}

type Options = {
  platform: Platform;
  host: HTMLElement;
  server: string;
  serverName: string;
  language: string;
  onSession(session: Session): Promise<void>;
  onClose(): void;
};

export function openRegistration({ platform, host, server, serverName, language, onSession, onClose }: Options) {
  const form = document.createElement("form");
  form.id = "register-form";
  form.noValidate = true;
  const heading = document.createElement("h2");
  const progress = document.createElement("p");
  progress.className = "register-progress";
  const fields = document.createElement("div");
  fields.className = "register-fields";
  const status = document.createElement("p");
  status.className = "login-status";
  status.setAttribute("role", "status");
  const submit = document.createElement("button");
  submit.className = "primary";
  const back = document.createElement("button");
  back.type = "button";
  back.className = "link-button";
  back.textContent = t("register.back");
  form.append(heading, progress, fields, status, submit, back);
  host.append(form);

  let username = "";
  let password = "";
  let stages: string[] = [];
  let completed: string[] = [];
  let session = "";
  let params: unknown;
  let baseUrl = server;
  let action: () => Promise<void> = async () => {};
  let busy = false;

  const close = () => {
    password = "";
    form.remove();
    onClose();
  };
  back.onclick = () => { if (form.dataset.step === "account") close(); else showAccount(); };

  const note = (text: string) => {
    const paragraph = document.createElement("p");
    paragraph.className = "register-note";
    paragraph.textContent = text;
    return paragraph;
  };
  const input = (id: string, label: string, type: string, autocomplete: AutoFill) => {
    const wrapper = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = label;
    const control = document.createElement("input");
    control.id = id;
    control.type = type;
    control.autocomplete = autocomplete;
    control.spellcheck = false;
    control.autocapitalize = "off";
    wrapper.append(caption, control);
    return { wrapper, control };
  };

  function show(step: string, title: string, button: string, content: Node[], run: () => Promise<void>) {
    form.dataset.step = step;
    heading.textContent = title;
    fields.replaceChildren(...content);
    submit.textContent = button;
    submit.disabled = false;
    status.textContent = "";
    action = run;
    const visible = stages.filter((stage) => stage !== "m.login.dummy");
    const position = step === "account" ? 1 : 2 + visible.filter((stage) => completed.includes(stage)).length;
    progress.hidden = !visible.length || step === "account";
    progress.textContent = t("register.step", { step: position, total: visible.length + 1 });
    fields.querySelector("input")?.focus();
  }

  async function send(auth?: Record<string, unknown>) {
    const reply = await platform.registration!(server, { kind: "register", username, password, auth });
    baseUrl = reply.baseUrl;
    if (reply.session) {
      password = "";
      status.textContent = t("register.done");
      await onSession(reply.session);
      return;
    }
    const flows = chooseFlow(reply.data.flows);
    if (reply.status !== 401 || !flows) {
      status.textContent = registrationError(reply);
      return;
    }
    if (!auth) { stages = flows; params = reply.data.params; }
    session = String(reply.data.session ?? session);
    completed = Array.isArray(reply.data.completed) ? reply.data.completed.map(String) : [];
    if (reply.data.errcode) status.textContent = registrationError(reply);
    else await next();
  }

  async function next() {
    const stage = stages.find((entry) => !completed.includes(entry));
    if (!stage) return send({ session });
    if (stage === "m.login.dummy") return send({ type: stage, session });
    if (isToken(stage)) {
      const token = input("register-token", t("register.token"), "text", "one-time-code");
      return show("token", t("register.tokenTitle"), t("register.continue"), [note(t("register.tokenHint", { server: serverName })), token.wrapper],
        async () => {
          if (!token.control.value.trim()) return token.control.focus();
          await send({ type: stage, token: token.control.value.trim(), session });
        });
    }
    if (stage === "m.login.terms") {
      const list = document.createElement("ul");
      list.className = "register-policies";
      for (const policy of termsPolicies(params, language)) {
        const item = document.createElement("li");
        const link = document.createElement("button");
        link.type = "button";
        link.className = "link-button";
        link.textContent = policy.name;
        link.onclick = () => void platform.openLink(policy.url).catch(() => { status.textContent = t("chat.openLinkFailed"); });
        item.append(link);
        list.append(item);
      }
      const accept = document.createElement("label");
      accept.className = "setting-checkbox";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.id = "register-accept";
      const text = document.createElement("span");
      text.textContent = t("register.accept");
      accept.append(box, text);
      return show("terms", t("register.termsTitle", { server: serverName }), t("register.continue"), [list, accept], async () => {
        if (!box.checked) { status.textContent = t("register.acceptFirst"); return; }
        await send({ type: stage, session });
      });
    }
    if (stage === "m.login.email.identity") {
      const email = input("register-email", t("register.email"), "email", "email");
      const clientSecret = crypto.randomUUID().replace(/-/gu, "");
      let attempt = 0;
      return show("email", t("register.emailTitle"), t("register.sendMail"), [note(t("register.emailHint")), email.wrapper], async () => {
        if (!/^\S+@\S+\.\S+$/u.test(email.control.value.trim())) return email.control.focus();
        const reply = await platform.registration!(server, { kind: "email", email: email.control.value.trim(), clientSecret, attempt: ++attempt });
        const sid = reply.data.sid;
        if (reply.status !== 200 || typeof sid !== "string") { status.textContent = registrationError(reply); return; }
        show("email-confirm", t("register.confirmTitle"), t("register.confirmed"),
          [note(t("register.confirmHint", { email: email.control.value.trim() }))],
          () => send({ type: stage, threepid_creds: { sid, client_secret: clientSecret }, session }));
      });
    }
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = t("register.openBrowser");
    open.onclick = () => void platform.openLink(
      `${baseUrl}/_matrix/client/v3/auth/${encodeURIComponent(stage)}/fallback/web?session=${encodeURIComponent(session)}`,
    ).catch(() => { status.textContent = t("chat.openLinkFailed"); });
    show("browser", t("register.browserTitle"), t("register.continue"), [note(t("register.browserHint", { server: serverName })), open],
      () => send({ session }));
  }

  function showAccount() {
    stages = [];
    completed = [];
    session = "";
    const name = input("register-user", t("login.username"), "text", "username");
    const first = input("register-password", t("login.password"), "password", "new-password");
    const repeat = input("register-repeat", t("register.repeat"), "password", "new-password");
    const availability = note("");
    availability.id = "register-availability";
    name.control.value = username;
    name.control.onblur = () => {
      const wanted = name.control.value.trim().toLowerCase();
      if (!wanted) return;
      void platform.registration!(server, { kind: "available", username: wanted }).then((reply) => {
        if (name.control.value.trim().toLowerCase() !== wanted) return;
        availability.textContent = reply.status === 200 ? t("register.free") : reply.data.errcode ? registrationError(reply) : "";
      }).catch(() => {});
    };
    name.control.oninput = () => { availability.textContent = ""; };
    show("account", t("register.title", { server: serverName }), t("register.continue"),
      [name.wrapper, availability, first.wrapper, repeat.wrapper], async () => {
        username = name.control.value.trim().toLowerCase();
        if (!/^[a-z0-9._=/+-]{1,200}$/u.test(username)) { status.textContent = t("register.invalidName"); return name.control.focus(); }
        if (first.control.value.length < 8) { status.textContent = t("register.shortPassword"); return first.control.focus(); }
        if (first.control.value !== repeat.control.value) { status.textContent = t("register.mismatch"); return repeat.control.focus(); }
        password = first.control.value;
        await send();
      });
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    submit.disabled = true;
    status.textContent = "";
    void action().catch(() => { status.textContent = t("login.unreachable"); })
      .finally(() => { busy = false; submit.disabled = false; });
  };
  showAccount();
}
