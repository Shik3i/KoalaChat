/**
 * The menus of the call bar open upwards. A docked or folded call panel sits at the top of the window, so without
 * room above the menu opens downwards instead of leaving the window.
 */
export function bindCallMenuPlacement(menu: HTMLDetailsElement, signal?: AbortSignal) {
  const popover = menu.querySelector<HTMLElement>(".call-device-popover");
  if (!popover) return;
  menu.addEventListener("toggle", () => {
    if (!menu.open) return;
    const { top, bottom } = menu.getBoundingClientRect();
    const above = top;
    const below = window.innerHeight - bottom;
    // 16px: the gap to the button plus a little distance from the window edge.
    popover.dataset.below = String(above < popover.offsetHeight + 16 && below > above);
  }, { signal });
}
