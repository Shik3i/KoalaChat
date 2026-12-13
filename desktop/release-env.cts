// Release builds ignore the lab and test switches (S-04). Imported first in main.cts, before any
// module reads them at load time. Packages built with `--production` carry the marker file.
import { app } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const releaseBuild = app.isPackaged && existsSync(join(app.getAppPath(), "release-build"));

if (releaseBuild) {
  for (const name of Object.keys(process.env)) {
    const upper = name.toUpperCase();
    if (upper.startsWith("KOALA_LAB_") || upper.startsWith("KOALA_TEST_")) delete process.env[name];
  }
}
