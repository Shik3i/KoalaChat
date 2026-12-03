import { t } from "./i18n";

export async function playCallTone(deviceId: string, volume: number, ring = false) {
  const context = new AudioContext() as AudioContext & { setSinkId?(deviceId: string): Promise<void> };
  try {
    if (deviceId) {
      if (!context.setSinkId) throw new Error(t("settings.callDeviceTestFailed"));
      await context.setSinkId(deviceId);
    }
    await context.resume();
    const now = context.currentTime;
    for (const [index, frequency] of (ring ? [440, 554, 440, 554] : [440, 554]).entries()) {
      const start = now + index * 0.19;
      const note = context.createOscillator();
      const level = context.createGain();
      note.frequency.value = frequency;
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(volume * 0.08, start + 0.015);
      level.gain.linearRampToValueAtTime(0, start + 0.15);
      note.connect(level).connect(context.destination);
      note.start(start);
      note.stop(start + 0.15);
    }
    window.setTimeout(() => void context.close().catch(() => {}), 1000);
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
}

export function bindCallDeviceTests(dialog: HTMLDialogElement, refreshDevices: () => Promise<void>) {
  const query = <T extends HTMLElement>(id: string) => dialog.querySelector<T>(`#${id}`)!;
  const mic = query<HTMLSelectElement>("pref-call-microphone");
  const camera = query<HTMLSelectElement>("pref-call-camera");
  const speaker = query<HTMLSelectElement>("pref-call-speaker");
  const volume = query<HTMLInputElement>("pref-call-volume");
  const microphoneTest = query<HTMLButtonElement>("test-call-microphone");
  const cameraTest = query<HTMLButtonElement>("test-call-camera");
  const speakerTest = query<HTMLButtonElement>("test-call-speaker");
  const preview = query<HTMLVideoElement>("call-camera-preview");
  const meter = query<HTMLMeterElement>("call-microphone-level");
  const status = query<HTMLElement>("call-device-test-status");
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let frame = 0;
  let request = 0;
  let active: "microphone" | "camera" | undefined;

  function updateLabels() {
    microphoneTest.textContent = t(active === "microphone" ? "settings.stopDeviceTest" : "settings.testMicrophone");
    cameraTest.textContent = t(active === "camera" ? "settings.stopDeviceTest" : "settings.testCamera");
  }

  function stop() {
    request++;
    active = undefined;
    cancelAnimationFrame(frame);
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    if (context) void context.close().catch(() => {});
    context = undefined;
    preview.srcObject = null;
    preview.hidden = true;
    meter.hidden = true;
    meter.value = 0;
    status.textContent = "";
    updateLabels();
  }

  async function start(kind: "microphone" | "camera") {
    const wasActive = active === kind;
    stop();
    if (wasActive) return;
    active = kind;
    updateLabels();
    const id = request;
    const selected = kind === "microphone" ? mic.value : camera.value;
    const constraint = selected ? { deviceId: { exact: selected } } : true;
    try {
      const captured = await navigator.mediaDevices.getUserMedia(kind === "microphone"
        ? { audio: constraint } : { video: constraint });
      if (id !== request || !dialog.open) {
        captured.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = captured;
      if (kind === "camera") {
        preview.srcObject = captured;
        preview.hidden = false;
      } else {
        const audio = new AudioContext();
        context = audio;
        const analyser = audio.createAnalyser();
        audio.createMediaStreamSource(captured).connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        meter.hidden = false;
        const measure = () => {
          analyser.getFloatTimeDomainData(samples);
          const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
          meter.value = Math.min(1, Math.sqrt(power) * 4);
          frame = requestAnimationFrame(measure);
        };
        measure();
      }
      await refreshDevices();
    } catch {
      if (id !== request) return;
      stop();
      status.textContent = t("settings.callDeviceTestFailed");
    }
  }

  microphoneTest.onclick = () => void start("microphone");
  cameraTest.onclick = () => void start("camera");
  speakerTest.onclick = () => {
    status.textContent = "";
    void playCallTone(speaker.value, Number(volume.value) / 100).catch(() => {
      if (dialog.open) status.textContent = t("settings.callDeviceTestFailed");
    });
  };
  mic.addEventListener("change", stop);
  camera.addEventListener("change", stop);
  return { stop, updateLabels };
}
