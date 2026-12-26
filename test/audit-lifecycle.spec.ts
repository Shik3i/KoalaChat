import { expect, test } from "@playwright/test";
import { MatrixError, type MatrixClient, type MatrixEvent } from "matrix-js-sdk";
import type { Conversation } from "../src/connector";
import { NotificationTracker } from "../src/notifications";
import { defaultPreferences } from "../src/preferences";
import { MatrixCallManager } from "../src/calls";
import { withCallTimeout } from "../src/call-timeout";
import { createKeyQueryGuard, type MatrixConnector, type Session } from "../src/matrix";
import { ProviderRegistry } from "../src/provider-registry";
import { createLlmController } from "../src/llm-ui";
import type { Platform, PublicLlmProfile } from "../src/platform";

test("shared Matrix rooms resolve to the account that owns the selected entry", () => {
  const roomId = "!fixture:koalachat.test";
  const primaryId = "@primary:koalachat.test";
  const secondaryId = "@secondary:koalachat.test";
  const fixture = (account: string) => ({
    account, ready: true, conversations: () => [{ id: roomId }], stop() {},
  }) as unknown as MatrixConnector;
  const registry = new ProviderRegistry(fixture(primaryId), {} as Session);
  const { providers } = registry as unknown as { providers: Map<string, MatrixConnector> };
  providers.set(secondaryId, fixture(secondaryId));
  const [first, second] = registry.conversations();
  expect(registry.connectorForRoom(first.id, first.accountId).account).toBe(primaryId);
  expect(registry.connectorForRoom(second.id, second.accountId).account).toBe(secondaryId);
  expect(registry.connectorForRoom(roomId).account).toBe(primaryId);
  registry.removeAccount(secondaryId);
  expect(() => registry.connectorForRoom(second.id, second.accountId)).toThrow("Matrix account is disconnected");
});

test("ending a call before microphone permission returns disposes the late stream", async () => {
  const capture = Promise.withResolvers<MediaStream>();
  let stopCount = 0;
  let permissionPrompts = 0;
  const previous = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: () => { permissionPrompts++; return capture.promise; } },
  });
  const matrix = {
    getRoom: () => ({ getMyMembership: () => "join", currentState: { getStateEvents: () => ({}) } }),
  } as unknown as MatrixClient;
  const manager = new MatrixCallManager(matrix, "@local:example.test", () => {});
  try {
    const starting = manager.startCall("!local:example.test", "audio");
    await manager.startCall("!local:example.test", "audio");
    expect(permissionPrompts).toBe(1);
    await manager.hangupCall();
    capture.resolve({ getTracks: () => [{ stop: () => { stopCount++; } }] } as unknown as MediaStream);
    await starting;
    expect(stopCount).toBe(1);
    expect(manager.activeCall()).toBeUndefined();
    expect(manager.streams().local).toBeUndefined();
  } finally {
    manager.stop();
    if (previous) Object.defineProperty(navigator, "mediaDevices", previous);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  }
});

test("reset invalidates in-flight LLM profile loads", async () => {
  const profiles = Promise.withResolvers<PublicLlmProfile[]>();
  const controller = createLlmController({
    platform: { load: async () => null, llmListProfiles: () => profiles.promise } as unknown as Platform,
    decorateCode: () => {},
    switchToAiView: () => {},
    shareToRoom: async () => {},
    status: () => {},
  });
  const loading = controller.load("local-test-profile");
  controller.reset();
  profiles.resolve([{ model: "fixture" } as PublicLlmProfile]);
  await loading;
  expect(controller.profiles()).toEqual([]);
  expect(controller.hasProfiles()).toBe(false);
});

test("failed display-track attachment stops capture and leaves sharing off", async () => {
  const localStop = { count: 0 };
  const displayStop = { count: 0 };
  const track = {
    readyState: "live",
    applyConstraints: async () => {},
    addEventListener() {},
    stop: () => { displayStop.count++; },
  };
  const sender = { replaceTrack: async () => { throw new Error("replacement failed"); } };
  const peer = {
    addTrack() {},
    addTransceiver() {},
    createOffer: async () => ({ type: "offer", sdp: "" }),
    setLocalDescription: async () => {},
    getTransceivers: () => [{ receiver: { track: { kind: "video" } }, sender }],
    close() {},
  };
  const matrix = {
    getRoom: () => ({ getMyMembership: () => "join", currentState: { getStateEvents: () => ({}) } }),
    turnServer: async () => ({}), getCrypto: () => undefined, sendEvent: async () => {},
  } as unknown as MatrixClient;
  const previous = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const rtc = globalThis.RTCPeerConnection;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop: () => { localStop.count++; } }],
        getVideoTracks: () => [],
      }),
      getDisplayMedia: async () => ({ getTracks: () => [track], getVideoTracks: () => [track] }),
    },
  });
  globalThis.RTCPeerConnection = class { constructor() { return peer; } } as unknown as typeof RTCPeerConnection;
  const manager = new MatrixCallManager(matrix, "@local:example.test", () => {});
  try {
    await manager.startCall("!local:example.test", "audio");
    await expect(manager.toggleScreenShare()).rejects.toThrow("replacement failed");
    expect(displayStop.count).toBe(1);
    expect(manager.activeCall()?.screenSharing).toBe(false);
    await manager.hangupCall();
    expect(localStop.count).toBe(1);
  } finally {
    manager.stop();
    globalThis.RTCPeerConnection = rtc;
    if (previous) Object.defineProperty(navigator, "mediaDevices", previous);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  }
});

test("notifications received under the PIN lock are kept out of Windows previews", () => {
  const tracker = new NotificationTracker();
  const accounts = new Set(["@local:example.test"]);
  const preferences = { ...defaultPreferences, desktopNotifications: "all" as const, notificationSound: false };
  const previews: string[] = [];
  const platform = { notify: async (_title: string, preview: string) => { previews.push(preview); } } as Platform;
  const room = {
    id: "!local:example.test", name: "Private room", unread: 1,
    messages: [{ id: "fixture", sender: "@remote:example.test", body: "Private message" }],
  } as Conversation;
  tracker.update(true, [], [], accounts, preferences, platform);
  tracker.update(true, [room], [], accounts, preferences, platform, new Date(), {}, true);
  tracker.update(true, [room], [], accounts, preferences, platform);
  expect(previews).toEqual([]);
});

test("an incoming call stays closed when its end signal arrives before the invitation", () => {
  const local = "@local:example.test";
  const remote = "@remote:example.test";
  const roomId = "!local:example.test";
  const calls = new MatrixCallManager({} as MatrixClient, local, () => {});
  const room = {
    currentState: { getStateEvents: () => ({}) },
    getMember: () => ({ name: "Remote" }),
  } as unknown as import("matrix-js-sdk").Room;
  const now = Date.now();
  function event(type: string, timestamp: number, sender = remote) {
    return {
      getId: () => type + timestamp + sender,
      getType: () => "m.call." + type,
      getRoomId: () => roomId,
      getSender: () => sender,
      getTs: () => timestamp,
      isEncrypted: () => true,
      isDecryptionFailure: () => false,
      getContent: () => ({ call_id: "fixture", offer: { sdp: "test" } }),
    } as unknown as import("matrix-js-sdk").MatrixEvent;
  }
  try {
    calls.handleEvent(event("hangup", now), room);
    calls.handleEvent(event("invite", now - 1), room);
    expect(calls.activeCall()).toBeUndefined();
    calls.handleEvent(event("invite", now + 1), room);
    calls.handleEvent(event("hangup", now + 2, "@other:example.test"), room);
    expect(calls.activeCall()?.phase).toBe("ringing");
    calls.handleEvent(event("hangup", now + 3), room);
    expect(calls.activeCall()).toBeUndefined();
  } finally { calls.stop(); }
});

test("call signalling outlasts the homeserver message rate limit", async () => {
  const roomId = "!local:example.test";
  const pending = { status: "not_sent" } as unknown as MatrixEvent;
  let attempts = 0;
  let cancelled = 0;
  const limited = () => {
    attempts++;
    if (attempts <= 3) {
      throw new MatrixError({ errcode: "M_LIMIT_EXCEEDED", error: "Too Many Requests", retry_after_ms: 600 }, 429, undefined, pending);
    }
    return Promise.resolve({ event_id: "$sent" });
  };
  const matrix = {
    getRoom: () => ({ getMyMembership: () => "join", currentState: { getStateEvents: () => ({}) } }),
    getCrypto: () => undefined,
    sendEvent: async () => limited(),
    resendEvent: async () => limited(),
    cancelPendingEvent: () => { cancelled++; },
  } as unknown as MatrixClient;
  const calls = new MatrixCallManager(matrix, "@local:example.test", () => {});
  const send = (calls as unknown as {
    sendCallEvent: (room: string, type: string, content: object, isCurrent?: () => boolean) => Promise<void>;
  }).sendCallEvent.bind(calls);
  try {
    await send(roomId, "m.call.invite", { call_id: "fixture" });
    expect(attempts).toBe(4);
    expect(cancelled).toBe(0);
    attempts = 0;
    await expect(send(roomId, "m.call.candidates", { call_id: "fixture" }, () => false)).rejects.toBeInstanceOf(MatrixError);
    expect(attempts).toBe(1);
    expect(cancelled).toBe(1);
  } finally { calls.stop(); }
});

test("only a repeated identical device-key query is slowed down", async () => {
  let clock = 0;
  const guard = createKeyQueryGuard({ windowMs: 1_000, freeRepeats: 2, baseDelay: 60, maxDelay: 200, now: () => clock });
  const timed = async (body: string) => { const start = performance.now(); await guard(body); return performance.now() - start; };
  // Different queries never wait, however many arrive.
  for (let i = 0; i < 30; i++) expect(await timed(JSON.stringify({ device_keys: { [`@u${i}:x`]: [] } }))).toBeLessThan(30);
  // The same query: two free repeats, then a growing, capped delay.
  const same = JSON.stringify({ device_keys: { "@stuck:x": [] } });
  for (let i = 0; i < 3; i++) expect(await timed(same)).toBeLessThan(30);
  expect(await timed(same)).toBeGreaterThanOrEqual(50);
  expect(await timed(same)).toBeGreaterThanOrEqual(100);
  const capped = await timed(same);
  expect(capped).toBeGreaterThanOrEqual(180);
  expect(capped).toBeLessThan(400);
  // After a quiet window the query is free again.
  clock += 5_000;
  expect(await timed(same)).toBeLessThan(30);
  const aborted = new AbortController();
  for (let i = 0; i < 3; i++) await guard(same);
  const pending = guard(same, aborted.signal);
  aborted.abort(new Error("cancelled"));
  await expect(pending).rejects.toThrow("cancelled");
});

/** A room on a homeserver that offers MatrixRTC; `joined` members decide between a 1:1 and a group call. */
function rtcFixture(joined: number, token: () => Promise<{ url: string; jwt: string; release?: () => void }>) {
  const local = "@local:example.test";
  const roomId = "!local:example.test";
  const room = {
    roomId, getMyMembership: () => "join", getJoinedMemberCount: () => joined,
    currentState: { getStateEvents: () => ({}), maySendStateEvent: () => true },
  };
  const session = { memberships: [], initialMembershipCalculated: Promise.resolve() };
  const matrix = {
    getRoom: () => room, getDeviceId: () => "DEVICE",
    getRTCTransports: async () => [{ type: "livekit", livekit_service_url: "https://jwt.example.test" }],
    matrixRTC: { on() {}, removeAllListeners() {}, getRoomSession: () => session },
  } as unknown as MatrixClient;
  return { roomId, manager: new MatrixCallManager(matrix, local, () => {}, token) };
}

for (const joined of [2, 3]) {
  test(`a MatrixRTC call that hangs while it is set up is shown and can be hung up (${joined} members)`, async () => {
    const tokens: PromiseWithResolvers<{ url: string; jwt: string; release: () => void }>[] = [];
    let released = 0;
    const { roomId, manager } = rtcFixture(joined, () => {
      tokens.push(Promise.withResolvers());
      return tokens.at(-1)!.promise;
    });
    const start = () => joined > 2 ? manager.joinGroup(roomId, "audio") : manager.startCall(roomId, "audio");
    try {
      const first = start();
      await expect.poll(() => tokens.length).toBe(1);
      expect(manager.activeCall()).toMatchObject({ roomId, phase: "connecting", direction: "outgoing", group: joined > 2 });
      expect(manager.setupStep()).toBe("token");
      await expect(start()).rejects.toThrow();
      await manager.hangupCall();
      expect(manager.activeCall()).toBeUndefined();
      // The next call starts although the first one still waits, and the late answer does not disturb it.
      const second = start();
      await expect.poll(() => tokens.length).toBe(2);
      tokens[0].resolve({ url: "wss://sfu.example.test", jwt: "late", release: () => { released++; } });
      await first;
      expect(released).toBe(1);
      expect(manager.activeCall()?.phase).toBe("connecting");
      tokens[1].reject(new Error("token refused"));
      await expect(second).rejects.toThrow("token refused");
      expect(manager.activeCall()).toBeUndefined();
      expect(manager.setupStep()).toBeUndefined();
    } finally { manager.stop(); }
  });
}

test("a KoalaChat group call that hangs while it is set up can be hung up", async () => {
  const roomId = "!local:example.test";
  const turn = Promise.withResolvers<object>();
  let asked = 0;
  const matrix = {
    getRoom: () => ({
      getMyMembership: () => "join", getInvitedAndJoinedMemberCount: () => 3, currentState: { getStateEvents: () => ({}) },
    }),
    turnServer: () => { asked++; return turn.promise; },
  } as unknown as MatrixClient;
  const manager = new MatrixCallManager(matrix, "@local:example.test", () => {});
  try {
    const first = manager.joinGroup(roomId, "audio");
    await expect.poll(() => asked).toBe(1);
    expect(manager.activeCall()).toMatchObject({ phase: "connecting", group: true });
    await manager.hangupCall();
    expect(manager.activeCall()).toBeUndefined();
    const second = manager.joinGroup(roomId, "audio");
    await expect.poll(() => asked).toBe(2);
    await manager.hangupCall();
    turn.resolve({});
    await Promise.all([first, second]);
    expect(manager.activeCall()).toBeUndefined();
  } finally { manager.stop(); }
});

test("a call setup step gives up instead of waiting forever", async () => {
  await expect(withCallTimeout("fixture", new Promise(() => {}), 20, "no answer")).rejects.toThrow("no answer");
  expect(await withCallTimeout("fixture", Promise.resolve("answer"), 20)).toBe("answer");
});
