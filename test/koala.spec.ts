import { expect, test } from "@playwright/test";
import { callKoalaState } from "../src/koala";

test("call koala follows the call phase and direction", () => {
  expect(callKoalaState({ phase: "ringing", direction: "outgoing" })).toBe("calling");
  expect(callKoalaState({ phase: "ringing", direction: "incoming" })).toBe("ringing");
  // 1:1: connecting follows the answer, so the koala takes the call; a group call still waits.
  expect(callKoalaState({ phase: "connecting", direction: "incoming" })).toBe("talking");
  expect(callKoalaState({ phase: "connecting", direction: "outgoing" })).toBe("talking");
  expect(callKoalaState({ phase: "connecting", direction: "outgoing", group: true })).toBe("calling");
  expect(callKoalaState({ phase: "connected", direction: "outgoing" })).toBe("talking");
  expect(callKoalaState({ phase: "ended", direction: "incoming" })).toBe("ended");
});
