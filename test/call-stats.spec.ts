import { expect, test } from "@playwright/test";
import {
  audioLevelPct, buildStatsReport, estimateMos, formatValue, jitterQuality, lossPct, lossQuality,
  mosQuality, overallQuality, pingMs, pingQuality, seriesStats, statEntries, statsLines,
  summarizeStats, totalKbps, trendDirection, type StatEntry,
} from "../src/call-stats";

/** A 1:1 call over TURN with audio and a shared screen, as Chrome reports it; `at` is the report time in ms. */
function report(at: number, step: number): StatEntry[] {
  return [
    { id: "T01", type: "transport", timestamp: at, selectedCandidatePairId: "CP1", iceState: "connected", dtlsState: "connected" },
    { id: "CP0", type: "candidate-pair", timestamp: at, localCandidateId: "L0", remoteCandidateId: "R0", state: "failed" },
    { id: "CP1", type: "candidate-pair", timestamp: at, localCandidateId: "L1", remoteCandidateId: "R1", state: "succeeded",
      nominated: true, currentRoundTripTime: 0.042, availableOutgoingBitrate: 2_500_000 },
    { id: "L1", type: "local-candidate", candidateType: "relay", protocol: "udp", relayProtocol: "tls", address: "203.0.113.7", port: 50_001 },
    { id: "R1", type: "remote-candidate", candidateType: "srflx", protocol: "udp", address: "2001:db8::1", port: 3478 },
    { id: "COa", type: "codec", mimeType: "audio/opus", clockRate: 48_000 },
    { id: "COv", type: "codec", mimeType: "video/VP8", clockRate: 90_000 },
    { id: "IA", type: "inbound-rtp", kind: "audio", timestamp: at, codecId: "COa",
      bytesReceived: 10_000 + step * 4_000, packetsReceived: 500 + step * 48, packetsLost: 10 + step * 2, jitter: 0.012, audioLevel: 0.25 },
    { id: "OA", type: "outbound-rtp", kind: "audio", timestamp: at, codecId: "COa", mediaSourceId: "MSa",
      bytesSent: 8_000 + step * 4_000, packetsSent: 400 + step * 50 },
    { id: "MSa", type: "media-source", kind: "audio", audioLevel: 0.5 },
    { id: "RIA", type: "remote-inbound-rtp", kind: "audio", roundTripTime: 0.05, fractionLost: 0.03 },
    // An idle transceiver next to the live one: it must not hide the live stream's picture size.
    { id: "OV0", type: "outbound-rtp", kind: "video", timestamp: at, bytesSent: 0, packetsSent: 0 },
    { id: "OV1", type: "outbound-rtp", kind: "video", timestamp: at, codecId: "COv", bytesSent: 50_000 + step * 125_000,
      packetsSent: 900 + step * 100, frameWidth: 1920, frameHeight: 1080, framesPerSecond: 15,
      qualityLimitationReason: "bandwidth", nackCount: 3, pliCount: 1, keyFramesEncoded: 4 },
  ];
}

test("A report becomes ping, route, rates and interval loss; missing values stay a dash", () => {
  const first = summarizeStats(report(1_000, 0));
  expect(first.connection).toMatchObject({
    iceState: "connected", dtlsState: "connected", localType: "relay", remoteType: "srflx", relay: true,
    protocol: "udp", relayProtocol: "tls", localAddress: "203.0.113.7:50001", remoteAddress: "[2001:db8::1]:3478",
  });
  expect(pingMs(first)).toBeCloseTo(42);
  expect(first.connection.outgoingKbps).toBe(2500);
  // Rates and loss need a second report: until then they are unknown, never zero.
  expect(first.audioIn.kbps).toBeUndefined();
  expect(lossPct(first)).toBeUndefined();
  expect(formatValue(first.audioIn.kbps, "kbit/s")).toBe("–");
  expect(first.audioIn).toMatchObject({ codec: "opus", jitterMs: 12, level: 0.25, packets: 500 });
  expect(first.audioOut).toMatchObject({ level: 0.5, remoteLossPct: 3, remoteRttMs: 50 });
  expect(first.videoOut).toMatchObject({ present: true, width: 1920, height: 1080, fps: 15, codec: "VP8", limitation: "bandwidth", nacks: 3, plis: 1, keyframes: 4 });
  expect(first.videoIn.present).toBe(false);

  const second = summarizeStats(report(2_000, 1), report(1_000, 0));
  expect(second.audioIn.kbps).toBe(32);
  expect(second.audioOut.kbps).toBe(32);
  expect(second.videoOut.kbps).toBe(1000);
  expect(totalKbps(second, "out")).toBe(1032);
  // 2 lost and 48 received in this second: 4 %, not the 2 % of the running totals.
  expect(second.audioIn.lossPct).toBeCloseTo(4);
  expect(lossPct(second)).toBeCloseTo(4);
});

test("Without a selected pair the other side's report gives the ping; a restarted stream gives no rate", () => {
  const entries = report(1_000, 0).filter((entry) => !["T01", "CP1"].includes(entry.id));
  const metrics = summarizeStats(entries);
  expect(metrics.connection.relay).toBeUndefined();
  expect(pingMs(metrics)).toBe(50);
  const restarted = report(2_000, 0).map((entry) => entry.id === "IA" ? { ...entry, bytesReceived: 100 } : entry);
  expect(summarizeStats(restarted, report(1_000, 1)).audioIn.kbps).toBeUndefined();
});

test("Reports of several tracks merge by id", () => {
  const a = new Map<string, unknown>([["T01", { id: "T01", type: "transport" }], ["IA", { id: "IA", type: "inbound-rtp", kind: "audio" }]]);
  const b = new Map<string, unknown>([["T01", { id: "T01", type: "transport" }], ["IV", { id: "IV", type: "inbound-rtp", kind: "video" }]]);
  const merged = statEntries(a as unknown as RTCStatsReport, undefined, b as unknown as RTCStatsReport);
  expect(merged.map((entry) => entry.id).sort()).toEqual(["IA", "IV", "T01"]);
});

test("A replacement with the same stream count, missing loss counters and counter resets stay unknown", () => {
  const before = report(1_000, 0);
  const after = report(2_000, 1);
  const changed = (fields: Partial<StatEntry>) => after.map((entry) => entry.id === "IA" ? { ...entry, ...fields } : entry);
  for (const fields of [{ id: "IB" }, { trackId: "replacement" }, { packetsReceived: 0 }, { timestamp: 1000 }]) {
    const stream = summarizeStats(changed(fields), before).audioIn;
    expect(stream.kbps).toBeUndefined();
    expect(stream.lossPct).toBeUndefined();
  }
  const unknown = summarizeStats(changed({ packetsLost: undefined }), before).audioIn;
  expect(unknown.kbps).toBe(32);
  expect(unknown.lossPct).toBeUndefined();
  expect(summarizeStats(changed({ packetsLost: 10 }), before).audioIn.lossPct).toBe(0);
});

test("A silent screen track is present, and a participant has no server ping", () => {
  const microphone = { id: "MIC", type: "inbound-rtp", kind: "audio", source: "microphone", audioLevel: 0.4 } as const;
  const screenAudio = { id: "SCREEN", type: "inbound-rtp", kind: "audio", source: "screen_share_audio", audioLevel: 0 } as const;
  const absent = summarizeStats([microphone], undefined, { id: "peer", tracks: ["microphone"] });
  const silent = summarizeStats([microphone, screenAudio, ...report(1000, 0).filter((entry) => entry.type === "transport" || entry.type === "candidate-pair")],
    undefined, { id: "peer", tracks: ["microphone", "screen_share_audio"] });
  expect(absent.media?.find(({ source }) => source === "screen_share_audio")?.input.present).toBe(false);
  expect(silent.media?.find(({ source }) => source === "screen_share_audio")?.input).toMatchObject({ present: true, level: 0 });
  expect(silent.media?.find(({ source }) => source === "microphone")?.input.level).toBe(0.4);
  expect(pingMs(silent)).toBeUndefined();
  expect(statsLines(silent).some(({ section }) => section === "Verbindung")).toBe(false);
  const download = summarizeStats(report(1000, 0), undefined, { id: "downlink", server: "download" });
  expect(statsLines(download)[0].lines).toContainEqual({ label: "Server-Ping", value: "42 ms" });
});

test("The copied report masks addresses unless allowed, and lists the call's switches", () => {
  const metrics = summarizeStats(report(2_000, 1), report(1_000, 0));
  const input = {
    at: new Date("2026-12-19T22:00:00Z"),
    app: { version: "0.10.1", platform: "darwin", arch: "arm64", electron: "45.7.0" },
    mode: "1:1 (direkt) · video", duration: "03:12", phase: "connected", switches: ["Mikro stumm"],
    peers: [{ name: "Justus", connectionState: "connected", metrics }, { name: "Gast", connectionState: "failed" }],
    includeAddresses: false,
  };
  const masked = buildStatsReport(input);
  expect(masked).toContain("0.10.1 · darwin arm64 · Electron 45.7.0");
  expect(masked).toContain("## Justus (connected)");
  expect(masked).toContain("Ping: 42 ms");
  expect(masked).toContain("über TURN (relay/tls → srflx)");
  expect(masked).toContain("1920×1080 @ 15 fps");
  expect(masked).toContain("Schalter: Mikro stumm");
  expect(masked).toContain("## Gast (failed)");
  expect(masked).not.toContain("203.0.113.7");
  expect(masked).not.toContain("2001:db8");
  const full = buildStatsReport({ ...input, includeAddresses: true });
  expect(full).toContain("203.0.113.7:50001 → [2001:db8::1]:3478");
  // An audio-only call has no video section at all.
  const audioOnly = summarizeStats(report(1_000, 0).filter((entry) => entry.kind !== "video"));
  expect(statsLines(audioOnly).map((section) => section.section)).toEqual(["Verbindung", "Audio"]);
});

test("Quality thresholds, MOS estimation, trends, seriesStats and audioLevelPct work cleanly", () => {
  expect(pingQuality(undefined)).toBe("unknown");
  expect(pingQuality(35)).toBe("good");
  expect(pingQuality(95)).toBe("warn");
  expect(pingQuality(220)).toBe("bad");

  expect(lossQuality(0)).toBe("good");
  expect(lossQuality(2.5)).toBe("warn");
  expect(lossQuality(8)).toBe("bad");

  expect(jitterQuality(8)).toBe("good");
  expect(jitterQuality(35)).toBe("warn");
  expect(jitterQuality(80)).toBe("bad");

  const empty = summarizeStats([]);
  expect(estimateMos(empty)).toBeUndefined();
  expect(overallQuality(empty)).toBe("unknown");

  const good = summarizeStats(report(2_000, 1).map((e) => e.id === "IA" ? { ...e, packetsLost: 10 } : e), report(1_000, 0));
  const goodMos = estimateMos(good)!;
  expect(goodMos).toBeGreaterThanOrEqual(4.0);
  expect(mosQuality(goodMos)).toBe("good");
  expect(overallQuality(good)).toBe("good");

  const bad = summarizeStats(report(2_000, 1).map((e) => e.id === "IA" ? { ...e, packetsLost: 30, jitter: 0.08 } : e.id === "CP1" ? { ...e, currentRoundTripTime: 0.3 } : e), report(1_000, 0));
  expect(estimateMos(bad)!).toBeLessThan(3.3);
  expect(overallQuality(bad)).toBe("bad");

  expect(trendDirection([10, 11, 10, 10, 10, 30], 3)).toBe("up");
  expect(trendDirection([40, 38, 42, 39, 41, 20], 3)).toBe("down");
  expect(trendDirection([20, 21, 20, 19], 3)).toBe("flat");
  expect(trendDirection([20], 3)).toBe("flat");

  expect(seriesStats([undefined, 10, 20, 30])).toEqual({ min: 10, avg: 20, max: 30, latest: 30 });
  expect(seriesStats([undefined])).toEqual({});

  expect(audioLevelPct(undefined)).toBe(0);
  expect(audioLevelPct(-0.2)).toBe(0);
  expect(audioLevelPct(0.456)).toBe(46);
  expect(audioLevelPct(1.5)).toBe(100);
});
