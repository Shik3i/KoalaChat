# Laufzeit und Labor

Abgleich der stabilen Versionen am 6. Dezember 2026 (v0.6.0). Der lokale Build verwendet Node.js `24.22.3` LTS mit npm `11.19.1` und `@types/node@24.19.5`. Node 26 ist eine eigene LTS-Linie. Dieses Labor pinnt Node 24 für einen reproduzierbaren Build und dieselbe Version im Pre-Push-Hook. [Node.js 24.22.3](https://nodejs.org/en/blog/release/v24.22.3)

| Paket | Gepinnt | Entscheidung |
| --- | --- | --- |
| `matrix-js-sdk` | `45.2.0` | Aktueller stabiler SDK-Release. Seine Abhängigkeit verlangt exakt `@matrix-org/matrix-sdk-crypto-wasm@18.9.2`. WASM `19.0.1` bleibt bis zu einem dazu passenden stabilen SDK zurückgestellt. |
| `electron`, `vite`, `@playwright/test` | `45.7.0`, `8.4.1`, `1.65.2` | Electron 45.7.0 (Stand 0.7.0). Installation, Desktop-Build und Laborsuite laufen unter Node 24. |
| `typescript` | `7.0.2` | Renderer-Typecheck und Desktop-Emit verwenden den nativen Compiler mit `rootDir: "desktop"`. |
| `dompurify`, `highlight.js`, `markdown-it` | `3.5.1`, `11.12.0`, `15.0.3` | `markdown-it` exportiert eigene `.d.mts`- und `.d.cts`-Dateien. Das separate Typenpaket entfällt. |
| `livekit-client`, `pdfjs-dist` | `2.26.3`, `6.5.438` | MatrixRTC-/Element-Call-Anrufe (`livekit-client`) und lokale PDF-Vorschau im Renderer (`pdfjs-dist`). |
| `temml` | `0.14.1` | Formeln in Nachrichten (F-08) als MathML, nachgeladen nur bei `data-mx-maths`, mit `trust: false`. MIT, Lizenztext unter `public/licenses/temml.txt`. |
| `jsqr`, `qrcode`, `@types/qrcode` | `1.4.0`, `1.5.4`, `1.5.6` | `jsqr` veröffentlichte `1.4.0` im April 2021. Der QR-Pfad hat eine Größenprüfung vor dem Decodieren. Ein Wechsel des Decoders bleibt offen, bis ein konkreter Vorteil im KoalaChat-Labor nachweisbar ist. |

[Matrix SDK 45.2.0](https://registry.npmjs.org/matrix-js-sdk/45.2.0) · [TypeScript 7](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) · [markdown-it 15.0.3](https://registry.npmjs.org/markdown-it/15.0.3) · [jsQR](https://github.com/cozmo/jsQR)

## Synapse-Image

Der neueste stabile Upstream-Release und der lokale Laborstand waren beide `ghcr.io/element-hq/synapse:v1.166.0`. `docker buildx imagetools inspect ghcr.io/element-hq/synapse:v1.166.0` und `docker image inspect ghcr.io/element-hq/synapse:v1.166.0` bestätigen den OCI-Index `sha256:2cdc84f1de4687af89e4b7b1fe7b5f93e0ee7913243b63f79b05319cb6a8f525`. Die Paketprüfung lief auf `linux/amd64`, Manifest `sha256:a307142714681c1e136c100273019f7e9cbf51068e243674b955f2718b3e1b26`. [Synapse 1.166.0](https://github.com/element-hq/synapse/releases/tag/v1.166.0)

| Debian-Binärpaket | Installiert | Korrigierte Debian-Trixie-Version |
| --- | --- | --- |
| `libzstd1:amd64` | `1.5.7+dfsg-1` | `1.5.7+dfsg-1+deb13u1` nach [DSA-6657-1](https://security-tracker.debian.org/tracker/DSA-6657-1) |
| `login.defs`, `passwd` | `1:4.17.4-2` | `1:4.17.4-2+deb13u1` nach [DSA-6661-1](https://security-tracker.debian.org/tracker/DSA-6661-1) |

Der Paketabgleich verwendet `docker compose exec -T synapse dpkg-query -W '-f=${binary:Package} ${source:Package} ${Version}\n'`. Das Labor läuft mit dem geprüften Upstream-Stand. Der Digest-Pin für ein korrigiertes Image bleibt bis zu einem verifizierten Image mit beiden Paketfixes offen.
