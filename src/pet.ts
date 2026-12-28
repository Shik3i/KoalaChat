import type { PetCommand, PetOverlay, PetView } from "../desktop/pet-contract.cjs";
import { PetActor } from "./koala/pet-actor";
import "./pet.css";

const bridge = (window as Window & { koalaPetOverlay?: PetOverlay }).koalaPetOverlay;
const host = document.querySelector<HTMLElement>("#pet")!;
if (bridge) {
  const actor = new PetActor(host, false);
  let hit = false;
  let pointer: { x: number; y: number } | undefined;
  let origin: { x: number; y: number; pointer: number } | undefined;
  let lastDrag: { x: number; at: number } | undefined;
  let moved = false;
  let dragFrame = 0;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;
  const invoke = (command: PetCommand) => { void bridge.command(command).catch(() => {}); };
  const systemMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const apply = ({ activity, revision, reduceMotion, held, label, act }: PetView) => {
    document.documentElement.dataset.reduceMotion = String(reduceMotion);
    host.setAttribute("aria-label", label);
    actor.set(activity, revision, held);
    actor.setAct(act);
  };
  bridge.onView(apply);
  void bridge.ready(systemMotion.matches).then(apply).catch(() => {});
  systemMotion.addEventListener("change", ({ matches }) => { void bridge.motion(matches).catch(() => {}); });

  function hover(x: number, y: number) {
    const next = actor.sprite.hits(x, y);
    if (next === hit) return;
    hit = next;
    host.toggleAttribute("data-hit", hit);
    void bridge!.hover(hit).catch(() => {});
  }

  host.addEventListener("pointermove", (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (!origin) return hover(event.clientX, event.clientY);
    if (origin.pointer !== event.pointerId) return;
    if (!moved && Math.hypot(event.screenX - origin.x, event.screenY - origin.y) < 5) return;
    moved = true;
    const now = performance.now();
    if (lastDrag && now > lastDrag.at) {
      const vx = ((event.screenX - lastDrag.x) / (now - lastDrag.at)) * 1000;
      if (Math.abs(vx) > 380) actor.swing(vx > 0 ? "left" : "right");
    }
    lastDrag = { x: event.screenX, at: now };
    host.toggleAttribute("data-drag", true);
    if (!dragFrame) dragFrame = requestAnimationFrame(() => { dragFrame = 0; invoke("move"); });
  });
  host.addEventListener("pointerleave", () => {
    pointer = undefined;
    if (!origin) hover(-1, -1);
  });
  actor.sprite.onBodyFrame = () => { if (!origin && pointer) hover(pointer.x, pointer.y); };
  host.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !actor.sprite.hits(event.clientX, event.clientY)) return;
    hover(event.clientX, event.clientY);
    origin = { x: event.screenX, y: event.screenY, pointer: event.pointerId };
    lastDrag = { x: event.screenX, at: performance.now() };
    moved = false;
    host.setPointerCapture(event.pointerId);
    invoke("grab");
  });
  const release = (event: PointerEvent) => {
    if (origin?.pointer !== event.pointerId) return;
    origin = undefined;
    lastDrag = undefined;
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
    if (moved && event.type === "pointerup") invoke("move");
    invoke(event.type === "pointerup" ? "release" : "cancel");
    host.toggleAttribute("data-drag", false);
    hover(event.clientX, event.clientY);
    if (moved || event.type !== "pointerup") return;
    if (clickTimer) {
      clearTimeout(clickTimer);
      clickTimer = undefined;
      invoke("open");
    } else clickTimer = setTimeout(() => { clickTimer = undefined; invoke("pet"); }, 350);
  };
  host.addEventListener("pointerup", release);
  host.addEventListener("pointercancel", release);
  host.addEventListener("lostpointercapture", release);
  host.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (!actor.sprite.hits(event.clientX, event.clientY)) return;
    pointer = undefined;
    hit = false;
    host.toggleAttribute("data-hit", false);
    invoke("menu");
  });
}
