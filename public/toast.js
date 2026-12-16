const toastEl = document.getElementById("toast");
const titleEl = document.getElementById("toast-title");
const bodyEl = document.getElementById("toast-body");
const closeEl = document.getElementById("toast-close");

let currentRoomId = "";

window.koalaToast?.onData((payload) => {
  currentRoomId = typeof payload?.roomId === "string" ? payload.roomId : "";
  // An update announcement has no chat behind it; the main process opens the update section.
  toastEl?.setAttribute("data-kind", payload?.kind === "update" ? "update" : "message");
  if (titleEl) titleEl.textContent = typeof payload?.title === "string" ? payload.title : "KoalaChat";
  if (bodyEl) bodyEl.textContent = typeof payload?.body === "string" ? payload.body : "";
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
