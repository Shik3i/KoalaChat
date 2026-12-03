import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const { isDisallowedDiscoveryHost } = require("../dist-main/profile.cjs");

test("Matrix discovery separates local and public address ranges", () => {
  for (const host of [
    "localhost.", "127.0.0.1", "[::ffff:7f00:1]", "[fe80::1]",
    "[ff02::1]", "169.254.1.1", "[64:ff9b::a00:1]",
  ]) expect(isDisallowedDiscoveryHost(host), host).toBe(true);

  for (const host of ["matrix.example.org", "1.1.1.1", "[2606:4700:4700::1111]"]) {
    expect(isDisallowedDiscoveryHost(host), host).toBe(false);
  }
});
