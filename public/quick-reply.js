"use strict";
(async () => {
  const get = (id) => document.getElementById(id);
  const context = await window.quickReply?.context();
  if (!context) return void window.quickReply?.close();
  get("title").textContent = context.title;
  get("excerpt").textContent = context.excerpt;
  get("text").placeholder = context.placeholder;
  get("text").setAttribute("aria-label", context.placeholder);
  get("send").textContent = context.send;
  get("close").textContent = context.close;
  get("close").onclick = () => window.quickReply.close();
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") window.quickReply.close();
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.target === get("text")) {
      event.preventDefault();
      get("form").requestSubmit();
    }
  });
  get("form").onsubmit = async (event) => {
    event.preventDefault();
    get("send").disabled = true;
    get("status").textContent = "";
    if (await window.quickReply.send(get("text").value)) return;
    get("send").disabled = false;
    get("status").textContent = context.failed;
  };
})();
