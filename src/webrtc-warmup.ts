// Chromium blocks the renderer for about a second on the first `new RTCPeerConnection()` while it
// asks the GPU process which hardware video encoders exist. WebCodecs runs the same query
// asynchronously, so starting it early (and awaiting it before the first peer connection) keeps
// the UI responsive when a call starts.
let ready: Promise<void> | undefined;

export function warmUpWebRtc(): Promise<void> {
  ready ??= (async () => {
    try {
      if (typeof VideoEncoder === "undefined") return;
      await VideoEncoder.isConfigSupported({ codec: "vp8", width: 640, height: 480, hardwareAcceleration: "prefer-hardware" });
    } catch {
      // Without WebCodecs the first peer connection simply pays the cost itself.
    }
  })();
  return ready;
}

/** Resolves once the encoder query is done; waits at most `limitMs` so a call never stalls on it. */
export function webRtcReady(limitMs = 3000): Promise<void> {
  return Promise.race([warmUpWebRtc(), new Promise<void>((resolve) => setTimeout(resolve, limitMs))]);
}
