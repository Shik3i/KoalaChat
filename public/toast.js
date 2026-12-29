const stackEl = document.getElementById("toast-stack");
/** Tracks Blob URLs per toast id so reused windows never leak avatar memory. */
const avatarUrls = new Map();

function revokeUrl(id) {
  const url = avatarUrls.get(id);
  if (!url) return;
  URL.revokeObjectURL(url);
  avatarUrls.delete(id);
}

function clearAllAvatarUrls() {
  for (const url of avatarUrls.values()) URL.revokeObjectURL(url);
  avatarUrls.clear();
}

function avatarBlobUrl(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/u.exec(dataUrl);
  if (!match || dataUrl.length > 131_072) return "";
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return URL.createObjectURL(new Blob([bytes], { type: match[1] }));
  } catch {
    return "";
  }
}

function renderToastItem(payload) {
  const id = payload.id;
  const isUpdate = payload?.kind === "update";
  const title = typeof payload?.title === "string" ? payload.title : "KoalaChat";

  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", "button");
  el.setAttribute("tabindex", "0");
  el.dataset.kind = isUpdate ? "update" : "message";

  const avatar = document.createElement("span");
  avatar.className = "toast-avatar";
  avatar.setAttribute("aria-hidden", "true");

  const img = document.createElement("img");
  img.className = "toast-icon";
  img.alt = "";
  img.width = 36;
  img.height = 36;

  const initials = document.createElement("span");
  initials.className = "toast-initials";

  if (isUpdate) {
    img.src = "/brand/icon.png";
    img.hidden = false;
    initials.hidden = true;
  } else {
    const nextUrl = typeof payload?.avatar === "string" ? avatarBlobUrl(payload.avatar) : "";
    if (nextUrl) {
      avatarUrls.set(id, nextUrl);
      img.src = nextUrl;
      img.hidden = false;
      initials.hidden = true;
    } else {
      img.hidden = true;
      initials.textContent = (typeof payload?.initials === "string" && payload.initials.trim())
        ? payload.initials.trim().slice(0, 2)
        : (title.replace(/^@/, "").trim().slice(0, 2) || "?").toUpperCase();
      initials.hidden = false;
    }
  }
  avatar.append(img, initials);

  const textWrap = document.createElement("div");
  textWrap.className = "toast-text";
  const titleEl = document.createElement("strong");
  titleEl.textContent = title;
  const bodyEl = document.createElement("span");
  bodyEl.textContent = typeof payload?.body === "string" ? payload.body : "";
  textWrap.append(titleEl, bodyEl);

  const closeBtn = document.createElement("button");
  closeBtn.className = "toast-close";
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    void window.koalaToast?.dismiss(id);
  });

  el.addEventListener("click", (event) => {
    if (event.target === closeBtn) return;
    void window.koalaToast?.open(id);
  });
  el.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      void window.koalaToast?.open(id);
    }
  });

  el.append(avatar, textWrap, closeBtn);
  return el;
}

window.addEventListener("unload", clearAllAvatarUrls);

window.koalaToast?.onData((payload) => {
  if (!stackEl) return;
  const corner = typeof payload?.corner === "string" ? payload.corner : "bottom-right";
  stackEl.dataset.corner = corner;
  const list = Array.isArray(payload?.items) ? payload.items : [];
  const nextIds = new Set();
  const fragment = document.createDocumentFragment();
  for (const item of list) {
    if (!item || typeof item.id !== "number") continue;
    nextIds.add(item.id);
    // Revoke previous URL before replacing in case a payload with the same id updates.
    revokeUrl(item.id);
    fragment.append(renderToastItem(item));
  }
  for (const id of [...avatarUrls.keys()]) {
    if (!nextIds.has(id)) revokeUrl(id);
  }
  stackEl.replaceChildren(fragment);
});
