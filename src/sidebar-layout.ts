import { sidebarMaxPx, sidebarMinPx, type Preferences } from "./preferences";

type Layout = Pick<Preferences, "sidebarPx" | "sidebarCollapsed">;

const clamp = (width: number) => Math.round(Math.min(sidebarMaxPx, Math.max(sidebarMinPx, width)));

/** Drag handle, keyboard resizing and the collapse buttons of the sidebar. */
export function bindSidebarLayout(root: ParentNode, current: () => Layout, update: (change: Partial<Layout>) => void) {
  const sidebar = root.querySelector<HTMLElement>(".sidebar")!;
  const handle = root.querySelector<HTMLElement>("#sidebar-resize")!;
  const collapse = root.querySelector<HTMLButtonElement>("#sidebar-collapse")!;
  const expand = root.querySelector<HTMLButtonElement>("#sidebar-expand")!;
  const setCollapsed = (sidebarCollapsed: boolean) => {
    update({ sidebarCollapsed });
    (sidebarCollapsed ? expand : collapse).focus();
  };
  const preview = (width: number) => {
    const root = document.documentElement;
    root.dataset.sidebarCustom = "true";
    root.style.setProperty("--sidebar-col", `${clamp(width)}px`);
    handle.setAttribute("aria-valuenow", String(clamp(width)));
  };
  handle.setAttribute("aria-valuemin", String(sidebarMinPx));
  handle.setAttribute("aria-valuemax", String(sidebarMaxPx));
  handle.onpointerdown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const left = sidebar.getBoundingClientRect().left;
    let width = sidebar.getBoundingClientRect().width;
    handle.setPointerCapture(event.pointerId);
    document.documentElement.dataset.resizing = "true";
    handle.onpointermove = (move) => {
      width = move.clientX - left;
      preview(width);
    };
    handle.onlostpointercapture = () => {
      handle.onpointermove = handle.onlostpointercapture = null;
      delete document.documentElement.dataset.resizing;
      update({ sidebarPx: clamp(width) });
    };
  };
  handle.ondblclick = () => update({ sidebarPx: 0 });
  handle.onkeydown = (event) => {
    const step = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
    if (!step) return;
    event.preventDefault();
    update({ sidebarPx: clamp((current().sidebarPx || sidebar.getBoundingClientRect().width) + step) });
  };
  collapse.onclick = () => setCollapsed(true);
  expand.onclick = () => setCollapsed(false);
}
