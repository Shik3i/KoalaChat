import { t } from "./i18n";

export type CallVoiceParticipant = {
  id: string;
  userId: string;
  name: string;
  avatarUrl?: string;
  tile: HTMLElement;
  hasVideo: boolean;
};

function mascot() {
  const koala = document.createElement("span");
  koala.className = "call-voice-koala";
  koala.setAttribute("aria-hidden", "true");
  const art = document.createElement("img");
  art.src = new URL("koala/koala-still.png", document.baseURI).href;
  art.alt = "";
  const headset = document.createElement("i");
  headset.className = "call-voice-headset";
  const mouth = document.createElement("i");
  mouth.className = "call-voice-mouth";
  koala.append(art, headset, mouth);
  return koala;
}

function speakerIcon() {
  const icon = document.createElement("span");
  icon.className = "call-voice-speaking";
  icon.setAttribute("aria-hidden", "true");
  icon.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
  return icon;
}

type VoiceView = {
  person: CallVoiceParticipant;
  chip: HTMLButtonElement;
  pick: HTMLButtonElement;
  tileAvatar: HTMLElement;
  chipAvatar: HTMLElement;
  label: HTMLElement;
};

export function bindCallVoiceView(
  rail: HTMLElement,
  renderAvatar: (element: HTMLElement, participant: CallVoiceParticipant) => void,
  toggleAvatar: (userId: string) => void,
) {
  const views = new Map<string, VoiceView>();
  const speakers = new Set<string>();

  function remove(view: VoiceView) {
    view.chip.remove();
    view.pick.remove();
    view.tileAvatar.remove();
    delete view.person.tile.dataset.voiceSpeaking;
  }

  function show(view: VoiceView, active: boolean) {
    const state = String(active);
    view.person.tile.dataset.voiceSpeaking = state;
    view.chip.dataset.voiceSpeaking = state;
    view.chip.setAttribute("aria-label", active ? t("calls.voiceSpeaking", { name: view.person.name }) : view.person.name);
    view.pick.setAttribute("aria-label", active
      ? `${view.pick.title}. ${t("calls.voiceSpeaking", { name: view.person.name })}` : view.pick.title);
  }

  function create(person: CallVoiceParticipant): VoiceView {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "call-voice-chip";
    const chipAvatar = document.createElement("span");
    chipAvatar.className = "call-voice-avatar";
    const label = document.createElement("span");
    label.className = "call-voice-label";
    chip.append(chipAvatar, label, speakerIcon());
    chip.onclick = () => toggleAvatar(person.userId);

    const pick = document.createElement("button");
    pick.type = "button";
    pick.className = "call-voice-pick";
    const mark = document.createElement("span");
    mark.className = "call-voice-option-icon";
    mark.setAttribute("aria-hidden", "true");
    pick.append(mark, speakerIcon());
    pick.onclick = () => toggleAvatar(person.userId);

    const tileAvatar = document.createElement("div");
    tileAvatar.className = "call-voice-avatar call-voice-tile-avatar";
    person.tile.append(tileAvatar, pick);
    rail.append(chip);
    return { person, chip, pick, tileAvatar, chipAvatar, label };
  }

  return {
    sync(people: CallVoiceParticipant[], selected: readonly string[]) {
      const current = new Map(people.map((person) => [person.id, person]));
      for (const [id, view] of views) {
        const person = current.get(id);
        if (person?.tile === view.person.tile && person.userId === view.person.userId) continue;
        remove(view);
        views.delete(id);
      }
      for (const person of people) {
        let view = views.get(person.id);
        const repaint = !view || view.person.name !== person.name || view.person.avatarUrl !== person.avatarUrl;
        if (!view) {
          view = create(person);
          views.set(person.id, view);
        }
        view.person = person;
        const koala = selected.includes(person.userId);
        view.label.textContent = person.name;
        view.pick.title = view.chip.title = t(koala ? "calls.voiceAvatarNormal" : "calls.voiceAvatarKoala", { name: person.name });
        view.pick.setAttribute("aria-pressed", String(koala));
        view.chip.setAttribute("aria-pressed", String(koala));
        view.tileAvatar.hidden = person.hasVideo;
        for (const holder of [view.tileAvatar, view.chipAvatar]) {
          if (!repaint && holder.dataset.koala === String(koala)) continue;
          holder.dataset.koala = String(koala);
          const avatar = koala ? mascot() : document.createElement("span");
          if (!koala) {
            avatar.className = "avatar";
            avatar.setAttribute("aria-hidden", "true");
            renderAvatar(avatar, person);
          }
          holder.replaceChildren(avatar);
        }
        show(view, speakers.has(person.id));
      }
      rail.hidden = people.length === 0;
    },
    setSpeaking(active: ReadonlySet<string>) {
      speakers.clear();
      active.forEach((id) => speakers.add(id));
      for (const [id, view] of views) show(view, speakers.has(id));
    },
    clear() {
      views.forEach(remove);
      views.clear();
      speakers.clear();
      rail.hidden = true;
    },
  };
}
