import type { KoalaExtension } from "../extension-host";
import { accessibilityFontsExtension } from "./accessibility-fonts";
import { qrCodeExtension } from "./qr-code";

/**
 * Bundled extensions, in settings order. To add one: create `src/extensions/<id>/` with an `index.ts`
 * exporting a `KoalaExtension` and a README, then list it here. See `docs/community-extensions.md`.
 */
export const bundledExtensions: readonly KoalaExtension[] = [qrCodeExtension, accessibilityFontsExtension];
