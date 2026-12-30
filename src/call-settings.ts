import { t } from "./i18n";
import { gateMicrophone, noiseGateRange } from "./noise-gate";
import type { Preferences } from "./preferences";
import { playSound, type SoundId } from "./sounds";

export async function playCallTone(deviceId: string, volume: number, sound: SoundId = "chime", signal?: AbortSignal, output?: AudioNode, fallbackToDefault = false) {
  try {
    await playSound(sound, Math.min(1, volume), deviceId, signal, output, fallbackToDefault);
  } catch {
    throw new Error(t("settings.callDeviceTestFailed"));
  }
}

export function bindCallDeviceTests(dialog: HTMLDialogElement, refreshDevices: () => Promise<void>,
  preferences: () => Preferences) {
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
    delete meter.dataset.open;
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
    const device = selected ? { deviceId: { exact: selected } } : {};
    try {
      const prefs = preferences();
      let captured = await navigator.mediaDevices.getUserMedia(kind === "camera" ? { video: selected ? device : true } : {
        audio: {
          ...device, echoCancellation: prefs.callEchoCancellation, noiseSuppression: prefs.callNoiseSuppression,
          autoGainControl: prefs.callAutomaticGain,
        },
      });
      const unprocessed = captured;
      // The meter shows the level the gate decides on, on the same scale as its threshold.
      if (kind === "microphone") {
        captured = await gateMicrophone(captured, prefs.callNoiseGateThreshold, ({ level, open }) => {
          meter.value = (level - noiseGateRange.min) / (noiseGateRange.max - noiseGateRange.min);
          meter.dataset.open = String(open || !preferences().callNoiseGate);
        }, prefs.callInputGain);
      }
      if (id !== request || !dialog.open) {
        captured.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = captured;
      if (kind === "camera") {
        preview.srcObject = captured;
        preview.hidden = false;
      } else if (captured !== unprocessed) {
        meter.hidden = false;
      } else {
        const audio = new AudioContext();
        context = audio;
        const analyser = audio.createAnalyser();
        audio.createMediaStreamSource(captured).connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        meter.hidden = false;
        const measure = () => {
          analyser.getFloatTimeDomainData(samples);
          let sum = 0;
          for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
          const power = sum / samples.length;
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
