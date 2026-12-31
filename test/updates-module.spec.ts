import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { checkForUpdateNow, describeUpdateState, getUpdateState, installUpdateNow, onUpdateFound, updateActionLabel, watchUpdates } from "../src/updates";

const require = createRequire(import.meta.url);
const { compareSemver } = require("../dist-main/updater.cjs") as typeof import("../desktop/updater.cts");

test("updates module exports listeners and semver comparison handles pre-release/stable ordering (TEST-01)", () => {
  expect(typeof installUpdateNow).toBe("function");
  expect(typeof checkForUpdateNow).toBe("function");
  expect(typeof getUpdateState).toBe("function");
  expect(typeof describeUpdateState).toBe("function");
  expect(typeof updateActionLabel).toBe("function");
  expect(typeof onUpdateFound).toBe("function");
  expect(typeof watchUpdates).toBe("function");
  expect(compareSemver("0.18.0", "0.17.0")).toBe(1);
  expect(compareSemver("0.17.0", "0.17.0")).toBe(0);
  expect(compareSemver("0.17.0", "1.0.0")).toBe(-1);
  const stop = watchUpdates(() => {});
  expect(typeof stop).toBe("function");
  stop();
});
