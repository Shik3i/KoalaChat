type OverlayConfig = {
  enabled: boolean;
  corner: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  display: string;
  opacity: number;
  scale: number;
  speakingOnly: boolean;
  showAvatars: boolean;
  locked: boolean;
  compact: boolean;
};

type OverlayParticipant = {
  id: string;
  name: string;
  initials: string;
  avatar?: string;
  speaking: boolean;
  muted: boolean;
  deafened: boolean;
  self: boolean;
  koala?: boolean;
  mutedSpeaking?: boolean;
  away?: { reason: string; since: number };
};

type OverlayPayload = {
  config: OverlayConfig;
  state: {
    active: boolean;
    roomName: string;
    muted: boolean;
    deafened: boolean;
    participants: OverlayParticipant[];
  };
};

declare global {
  interface Window {
    koalaOverlay?: {
      ready(): Promise<OverlayPayload>;
      onUpdate(handler: (payload: OverlayPayload) => void): void;
      drag(phase: "start" | "move" | "end"): Promise<void>;
    };
  }
}

const root = document.getElementById("overlay-root")!;
let locked = true;
let dragging = false;

function render(payload: OverlayPayload) {
  const { config, state } = payload;
  locked = config.locked;
  root.classList.toggle("compact", config.compact);
  root.classList.toggle("unlocked", !config.locked);
  const factor = Math.max(0.75, Math.min(1.5, config.scale / 100));
  root.style.opacity = String(Math.max(0.3, Math.min(1, config.opacity / 100)));
  root.style.width = `${100 / factor}%`;
  root.style.transform = `scale(${factor})`;

  const list = config.speakingOnly
    ? state.participants.filter((p) => p.speaking || (!config.locked && p.self))
    : state.participants;

  root.textContent = "";

  if (!config.compact && (state.roomName || !config.locked)) {
    const header = document.createElement("div");
    header.className = "overlay-header";
    header.textContent = !config.locked
      ? `${state.roomName || "Voice Overlay"} · Drag`
      : state.roomName;
    root.append(header);
  }

  for (const person of list) {
    const pill = document.createElement("div");
    pill.className = "overlay-pill";
    if (person.speaking) pill.classList.add("speaking");
    if (person.muted || person.deafened) pill.classList.add("muted");
    if (person.mutedSpeaking) pill.classList.add("muted-speaking");
    if (person.away) pill.classList.add("away");

    if (config.showAvatars) {
      const av = document.createElement("div");
      av.className = "overlay-avatar";
      if (person.avatar && /^(?:blob:|koala:\/\/app\/)/u.test(person.avatar)) {
        const img = document.createElement("img");
        img.src = person.avatar;
        img.alt = "";
        av.append(img);
      } else if (person.koala) {
        const img = document.createElement("img");
        img.src = new URL("koala/koala-still.png", document.baseURI).href;
        img.alt = "";
        img.className = "overlay-koala-portrait";
        av.append(img);
      } else {
        av.textContent = person.initials || person.name.slice(0, 2).toUpperCase();
      }
      pill.append(av);
    }

    const name = document.createElement("span");
    name.className = "overlay-name";
    name.textContent = person.name;
    pill.append(name);

    if (person.mutedSpeaking) {
      const warn = document.createElement("span");
      warn.className = "overlay-badge overlay-warn";
      warn.textContent = "🎙!";
      warn.title = "Muted & speaking";
      pill.append(warn);
    } else if (person.away) {
      const zzz = document.createElement("span");
      zzz.className = "overlay-badge overlay-away";
      const mins = Math.max(0, Math.floor((Date.now() - person.away.since) / 60_000));
      zzz.textContent = `💤 ${mins}m · ${person.away.reason}`;
      pill.append(zzz);
    } else if (person.deafened) {
      const badge = document.createElement("span");
      badge.className = "overlay-badge";
      badge.textContent = "🔇";
      pill.append(badge);
    } else if (person.muted) {
      const badge = document.createElement("span");
      badge.className = "overlay-badge";
      badge.textContent = "🎙×";
      pill.append(badge);
    }

    root.append(pill);
  }
}

let activePointerId: number | undefined;
let dragRaf: number | undefined;

const finishDrag = () => {
  if (!dragging) return;
  dragging = false;
  if (dragRaf !== undefined) {
    cancelAnimationFrame(dragRaf);
    dragRaf = undefined;
  }
  if (activePointerId !== undefined) {
    try { root.releasePointerCapture(activePointerId); } catch {}
    activePointerId = undefined;
  }
  void window.koalaOverlay?.drag("end");
};

root.addEventListener("pointerdown", (event) => {
  if (locked || dragging) return;
  dragging = true;
  activePointerId = event.pointerId;
  try { root.setPointerCapture(event.pointerId); } catch {}
  void window.koalaOverlay?.drag("start");
});
window.addEventListener("pointermove", () => {
  if (!dragging || dragRaf !== undefined) return;
  dragRaf = requestAnimationFrame(() => {
    dragRaf = undefined;
    if (dragging) void window.koalaOverlay?.drag("move");
  });
});
window.addEventListener("pointerup", finishDrag);
window.addEventListener("pointercancel", finishDrag);
window.addEventListener("blur", finishDrag);

window.koalaOverlay?.onUpdate(render);
void window.koalaOverlay?.ready().then(render).catch(() => {});

export {};
