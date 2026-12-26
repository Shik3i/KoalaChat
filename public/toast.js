const toastEl = document.getElementById("toast");
const iconEl = document.getElementById("toast-icon");
const initialsEl = document.getElementById("toast-initials");
const titleEl = document.getElementById("toast-title");
const bodyEl = document.getElementById("toast-body");
const closeEl = document.getElementById("toast-close");

let currentRoomId = "";
let avatarObjectUrl = "";

function clearAvatarUrl() {
  if (!avatarObjectUrl) return;
  URL.revokeObjectURL(avatarObjectUrl);
  avatarObjectUrl = "";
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

window.addEventListener("unload", clearAvatarUrl);

window.koalaToast?.onData((payload) => {
  currentRoomId = typeof payload?.roomId === "string" ? payload.roomId : "";
  // An update announcement has no chat behind it; the main process opens the update section.
  const isUpdate = payload?.kind === "update";
  toastEl?.setAttribute("data-kind", isUpdate ? "update" : "message");
  const title = typeof payload?.title === "string" ? payload.title : "KoalaChat";
  if (titleEl) titleEl.textContent = title;
  if (bodyEl) bodyEl.textContent = typeof payload?.body === "string" ? payload.body : "";
  if (iconEl && initialsEl) {
    clearAvatarUrl();
    if (isUpdate) {
      iconEl.src = "/brand/icon.png";
      iconEl.hidden = false;
      initialsEl.hidden = true;
    } else if (typeof payload?.avatar === "string" && (avatarObjectUrl = avatarBlobUrl(payload.avatar))) {
      iconEl.src = avatarObjectUrl;
      iconEl.hidden = false;
      initialsEl.hidden = true;
    } else {
      iconEl.hidden = true;
      initialsEl.textContent = (typeof payload?.initials === "string" && payload.initials.trim())
        ? payload.initials.trim().slice(0, 2)
        : (title.replace(/^@/, "").trim().slice(0, 2) || "?").toUpperCase();
      initialsEl.hidden = false;
    }
  }
});

toastEl?.addEventListener("click", (event) => {
  if (event.target === closeEl) return;
  void window.koalaToast?.open(currentRoomId);
});

toastEl?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    void window.koalaToast?.open(currentRoomId);
  }
});

closeEl?.addEventListener("click", (event) => {
  event.stopPropagation();
  void window.koalaToast?.dismiss();
});
