/**
 * 1-Click local AI assistant setup planner & orchestrator.
 * Selects the best signed tier for the user's hardware (RAM / GPU) and drives install -> start ->
 * health probe -> ready in a single click with clean progress steps.
 */

export type AiTier = "eco" | "balanced" | "quality";

export type HardwareProfile = {
  totalRamGb: number;
  hasGpu: boolean;
  freeDiskGb?: number;
};

export type AiTierRecommendation = {
  tier: AiTier;
  modelLabel: string;
  contextSize: number;
  gpuOffload: boolean;
  flashAttention: boolean;
  kvCacheQuant: boolean;
  estimatedRamGb: number;
  reason: string;
};

export function recommendAiTier(hw: HardwareProfile): AiTierRecommendation {
  const ram = Math.max(1, Number.isFinite(hw.totalRamGb) ? hw.totalRamGb : 8);
  if (hw.hasGpu && ram >= 16) {
    return {
      tier: "quality",
      modelLabel: "Qwen3 4B (Q4_K_M)",
      contextSize: 4096,
      gpuOffload: true,
      flashAttention: true,
      kvCacheQuant: true,
      estimatedRamGb: 3.4,
      reason: "GPU detected with ≥16 GB RAM — fast quality mode with Flash Attention & quantized KV cache.",
    };
  }
  if (ram >= 8) {
    return {
      tier: "balanced",
      modelLabel: "Qwen3 1.7B (Q4_K_M)",
      contextSize: 2048,
      gpuOffload: hw.hasGpu,
      flashAttention: hw.hasGpu,
      kvCacheQuant: true,
      estimatedRamGb: 1.8,
      reason: "Balanced default — crisp German/English replies with low RAM footprint.",
    };
  }
  return {
    tier: "eco",
    modelLabel: "Qwen3 1.7B (Q4_K_M · compact ctx)",
    contextSize: 1024,
    gpuOffload: false,
    flashAttention: false,
    kvCacheQuant: true,
    estimatedRamGb: 1.4,
    reason: "Low-memory mode — reduced context window and quantized KV cache for stability.",
  };
}

export type OneClickStep = "checking" | "installing" | "starting" | "probing" | "ready";

export type OneClickDeps = {
  isInstalled: () => Promise<boolean>;
  install: () => Promise<void>;
  isRunning: () => Promise<boolean>;
  start: () => Promise<void>;
  probe: () => Promise<boolean>;
  signal?: AbortSignal;
  onStep?: (step: OneClickStep) => void;
};

/** Executes the full local AI assistant setup in one deterministic, idempotent call. */
export async function runOneClickAiSetup(
  deps: OneClickDeps,
): Promise<{ ok: true; step: "ready" } | { ok: false; failedAt: OneClickStep; error: string; cancelled?: boolean }> {
  let step: OneClickStep = "checking";
  try {
    deps.signal?.throwIfAborted();
    deps.onStep?.("checking");
    if (!(await deps.isInstalled())) {
      deps.signal?.throwIfAborted();
      step = "installing";
      deps.onStep?.("installing");
      await deps.install();
    }
    deps.signal?.throwIfAborted();
    if (!(await deps.isRunning())) {
      deps.signal?.throwIfAborted();
      step = "starting";
      deps.onStep?.("starting");
      await deps.start();
    }
    deps.signal?.throwIfAborted();
    step = "probing";
    deps.onStep?.("probing");
    const healthy = await deps.probe();
    if (!healthy) return { ok: false, failedAt: "probing", error: "Local AI probe did not respond" };
    deps.onStep?.("ready");
    return { ok: true, step: "ready" };
  } catch (error) {
    if (deps.signal?.aborted || (error instanceof Error && (error.name === "AbortError" || /abort|cancel/iu.test(error.message)))) {
      return { ok: false, failedAt: step, error: error instanceof Error ? error.message : String(error), cancelled: true };
    }
    return { ok: false, failedAt: step, error: error instanceof Error ? error.message : String(error) };
  }
}
