# Laufzeit und Labor

Abgleich der stabilen Versionen (Stand 26. Dezember 2026). Host-Build, Tests und CI-Workflows verwenden Node.js `26.15.1` Active LTS (*Lithium*) mit npm `11.21.3`. Die ausgelieferte Desktop-App läuft in Electron `45.8.2` weiterhin auf dem eingebetteten Node.js `24.24.0` (V8 `15.6`, Chromium `156`); `@types/node` bleibt daher bewusst auf `24.19.5`, damit `tsc` keine Node-26-only-APIs in `desktop/*.cts` zulässt. [Node.js 26.15.1](https://nodejs.org/en/blog/release/v26.15.1)

| Paket | Gepinnt | Entscheidung |
| --- | --- | --- |
| `matrix-js-sdk` | `45.4.0` | Aktueller stabiler SDK-Release. Seine Abhängigkeit verlangt exakt `@matrix-org/matrix-sdk-crypto-wasm@19.3.1`, das gemeinsam mit dem SDK aktualisiert wurde. |
| `electron`, `vite`, `@playwright/test` | `45.8.2`, `8.4.5`, `1.66.1` | Host-Build/Tests auf Node `26.15.1` (`.node-version`); Electron `45.8.2` bündelt Node `24.24.0` (Node `26.15.1` folgt stabil mit Electron `46`). |
| `typescript` | `7.1.2` | Renderer-Typecheck und Desktop-Emit verwenden den nativen Compiler mit `rootDir: "desktop"`. |
| `dompurify`, `highlight.js`, `markdown-it` | `3.5.2`, `11.13.0`, `15.2.0` | `highlight.js` `11.13.0` enthält ReDoS-Fixes in mehreren Grammatiken. `markdown-it` exportiert eigene `.d.mts`- und `.d.cts`-Dateien. Das separate Typenpaket entfällt. |
| `livekit-client`, `pdfjs-dist` | `2.26.3`, `6.5.438` | MatrixRTC-/Element-Call-Anrufe (`livekit-client`) und lokale PDF-Vorschau im Renderer (`pdfjs-dist`). |
| `temml` | `0.14.1` | Formeln in Nachrichten (F-08) als MathML, nachgeladen nur bei `data-mx-maths`, mit `trust: false`. MIT, Lizenztext unter `public/licenses/temml.txt`. |
| `jsqr`, `qrcode`, `@types/qrcode` | `1.4.0`, `1.5.4`, `1.5.6` | `jsqr` veröffentlichte `1.4.0` im April 2021. Der QR-Pfad hat eine Größenprüfung vor dem Decodieren. Ein Wechsel des Decoders bleibt offen, bis ein konkreter Vorteil im KoalaChat-Labor nachweisbar ist. |

[Matrix SDK 45.4.0](https://registry.npmjs.org/matrix-js-sdk/45.4.0) · [TypeScript 7](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) · [markdown-it 15.2.0](https://registry.npmjs.org/markdown-it/15.2.0) · [jsQR](https://github.com/cozmo/jsQR)

## Synapse-Image

Der lokale Laborstand in `compose.yaml` ist `ghcr.io/element-hq/synapse:v1.167.0`. Die historische Debian-Paketprüfung unten bezieht sich auf `v1.166.0` (OCI-Index `sha256:2cdc84f1de4687af89e4b7b1fe7b5f93e0ee7913243b63f79b05319cb6a8f525`, `linux/amd64` `sha256:a307142714681c1e136c100273019f7e9cbf51068e243674b955f2718b3e1b26`). [Synapse 1.166.0](https://github.com/element-hq/synapse/releases/tag/v1.166.0)

| Debian-Binärpaket | Installiert | Korrigierte Debian-Trixie-Version |
| --- | --- | --- |
| `libzstd1:amd64` | `1.5.7+dfsg-1` | `1.5.7+dfsg-1+deb13u1` nach [DSA-6657-1](https://security-tracker.debian.org/tracker/DSA-6657-1) |
| `login.defs`, `passwd` | `1:4.17.4-2` | `1:4.17.4-2+deb13u1` nach [DSA-6661-1](https://security-tracker.debian.org/tracker/DSA-6661-1) |

Der Paketabgleich verwendet `docker compose exec -T synapse dpkg-query -W '-f=${binary:Package} ${source:Package} ${Version}\n'`. Das Labor läuft mit dem geprüften Upstream-Stand. Der Digest-Pin für ein korrigiertes Image bleibt bis zu einem verifizierten Image mit beiden Paketfixes offen.
