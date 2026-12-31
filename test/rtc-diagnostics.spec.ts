import { expect, test } from "@playwright/test";
import { setLocale, t } from "../src/i18n";
import { classifyRtcError } from "../src/rtc-calls";

test("classifyRtcError maps LiveKit connection failures to localized messages and safe codes", () => {
  setLocale("de");
  const pc = classifyRtcError(new Error("could not establish pc connection"), "connect");
  expect(pc).toEqual({
    code: "pc_connection_failed",
    message: t("calls.rtcPcConnectionFailed"),
  });
  expect(pc.message).toContain("WebRTC");

  const signal = classifyRtcError(new Error("could not establish signal connection: Failed to fetch"), "connect");
  expect(signal).toEqual({
    code: "signal_connection_failed",
    message: t("calls.rtcSignalConnectionFailed"),
  });

  const token = classifyRtcError(new Error("RTC_TOKEN_FAILED:502:M_UNKNOWN"), "token");
  expect(token).toEqual({ code: "rtc_token_failed", status: "502:M_UNKNOWN" });

  const declined = classifyRtcError(new Error("RTC_FOREIGN_DECLINED"), "token");
  expect(declined).toEqual({ code: "foreign_declined", message: t("calls.foreignDeclined") });

  expect(classifyRtcError(new Error("Permission denied"), "media").code).toBe("media_error");
  expect(classifyRtcError(new Error("worker timeout"), "connect").code).toBe("timeout");
  expect(classifyRtcError(new Error("unexpected"), "connect").code).toBe("unknown");

  setLocale("en");
  expect(classifyRtcError(new Error("could not establish pc connection"), "connect").message)
    .toBe(t("calls.rtcPcConnectionFailed"));
});
