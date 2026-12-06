import { sidebarMaxPx, sidebarMinPx, sidebarRailPx, sidebarRailSnapPx, type Preferences } from "./preferences";

type Layout = Pick<Preferences, "sidebarPx" | "sidebarCollapsed" | "sidebarRail">;

const clamp = (width: number) => Math.round(Math.min(sidebarMaxPx, Math.max(sidebarMinPx, width)));

/** Drag handle, keyboard resizing, avatar-rail snap and the collapse buttons of the sidebar. */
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
    const docRoot = document.documentElement;
    const isRail = width < sidebarRailSnapPx;
    const target = isRail ? sidebarRailPx : clamp(width);
    docRoot.toggleAttribute("data-sidebar-rail", isRail);
    docRoot.dataset.sidebarCustom = "true";
    docRoot.style.setProperty("--sidebar-col", `${target}px`);
    handle.setAttribute("aria-valuenow", String(target));
  };
  handle.setAttribute("aria-valuemin", String(sidebarRailPx));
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
      if (width < sidebarRailSnapPx) {
        update({ sidebarRail: true });
      } else {
        update({ sidebarRail: false, sidebarPx: clamp(width) });
      }
    };
  };
  handle.ondblclick = () => {
    const isRail = current().sidebarRail;
    update({ sidebarRail: !isRail, sidebarPx: isRail ? (current().sidebarPx || 0) : current().sidebarPx });
  };
  handle.onkeydown = (event) => {
    const step = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
    if (!step) return;
    event.preventDefault();
    const cur = current();
    const width = (cur.sidebarRail ? sidebarRailPx : (cur.sidebarPx || sidebar.getBoundingClientRect().width)) + step;
    if (width < sidebarRailSnapPx) update({ sidebarRail: true });
    else update({ sidebarRail: false, sidebarPx: clamp(width) });
  };
  collapse.onclick = () => {
    const cur = current();
    if (!cur.sidebarRail) update({ sidebarRail: true });
    else setCollapsed(true);
  };
  expand.onclick = () => setCollapsed(false);
}
