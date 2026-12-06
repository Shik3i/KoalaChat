# Architektur

| Bereich | Einstieg | Verantwortung |
| --- | --- | --- |
| Electron Main | [desktop/main.cts](../desktop/main.cts) | Fenster, Sitzungs- und Profilkontext, IPC-Handler, native Dialoge und Desktop-Dienste |
| Preload und Plattformvertrag | [desktop/preload.cts](../desktop/preload.cts), [src/platform.ts](../src/platform.ts) | Begrenzte typisierte Schnittstelle für den isolierten Renderer |
| Renderer | [src/main.ts](../src/main.ts), [src/workspace.ts](../src/workspace.ts), [src/virtual-timeline.ts](../src/virtual-timeline.ts), [src/room-stats-worker.ts](../src/room-stats-worker.ts), [src/settings.ts](../src/settings.ts) | Anwendung und Ansichten, Raumwechsel, Darstellung langer Verläufe, Streaming-Raumstatistiken im Web Worker, Einstellungen |
| Matrix | [src/connector.ts](../src/connector.ts), [src/matrix.ts](../src/matrix.ts), [src/matrix-wire.ts](../src/matrix-wire.ts) | Connector-Vertrag, Matrix SDK mit Rust/WASM-Krypto und Kontrolle des ausgehenden Matrix-Drahtformats |
| Geräte und Schlüssel | [src/device-verification.ts](../src/device-verification.ts), [src/device-identity.ts](../src/device-identity.ts), [src/recovery-settings.ts](../src/recovery-settings.ts) | Cross-Signing, SAS/QR, Secret Storage und Wiederherstellung |
| Anrufe | [src/calls.ts](../src/calls.ts), [src/group-calls.ts](../src/group-calls.ts), [src/call-settings.ts](../src/call-settings.ts) | Verschlüsselte 1:1- und Gruppenanrufe, Geräteauswahl |
| Profil und Tresor | [desktop/profile.cts](../desktop/profile.cts), [desktop/profile-vault.cts](../desktop/profile-vault.cts), [src/profile-protection.ts](../src/profile-protection.ts), [src/attachment-queue.ts](../src/attachment-queue.ts), [src/timeline-cache.ts](../src/timeline-cache.ts) | Asynchroner Plattformspeicher für Sitzung, Kryptostore-Schlüssel und lokale Zustände (koalesziertes Schreiben über `fs.promises` mit atomarem Rename), optionaler Passphrasen-Tresor, Anhangswarteschlange und Offline-Cache |
| Erweiterungen | [src/extensions.ts](../src/extensions.ts), [desktop/extension-catalog.cts](../desktop/extension-catalog.cts), [desktop/extension-download.cts](../desktop/extension-download.cts), [desktop/whisper-extension.cts](../desktop/whisper-extension.cts), [desktop/ocr-extension.cts](../desktop/ocr-extension.cts), [extensions/](../extensions/README.md) | Signierter Katalog, geprüfte Downloads von Upstream-Quellen, Whisper im Windows-AppContainer bzw. macOS-`sandbox-exec`, OCR-Worker mit WASM-Kern |
| KI | [src/llm.ts](../src/llm.ts), [src/llm-ui.ts](../src/llm-ui.ts), [desktop/llm.cts](../desktop/llm.cts) | Desktop-IPC für konfigurierte KI-Endpunkte. Externe Endpunkte sind eigene Datenpfade |
| Sprache | [src/i18n.ts](../src/i18n.ts), [desktop/i18n.cts](../desktop/i18n.cts), [locales/](../locales/) | Übersetzungen für Renderer und Main-Prozess |
| Updates und Paketierung | [desktop/updater.cts](../desktop/updater.cts), [scripts/package-desktop.mjs](../scripts/package-desktop.mjs), [scripts/release-local.mjs](../scripts/release-local.mjs), [.github/workflows/macos.yml](../.github/workflows/macos.yml) | Signierte Update-Manifeste, lokales Desktop-Paket/Release und macOS-arm64-Build |
| Experimentelles Web | [src/web-platform.ts](../src/web-platform.ts), [Dockerfile.web](../Dockerfile.web) | Web-Implementierung des Plattformvertrags und statisches Deployment |
| Tests | [playwright.config.ts](../playwright.config.ts), [test/](../test/), [compose.yaml](../compose.yaml), [lab/](../lab/) | Gezielte Modulprüfungen, Desktop-/Web-Harness und Synapse-Integration |

Beim Senden ruft der Renderer den Matrix-Connector auf. Der Connector nutzt SDK und Matrix-Drahtschutz. Die Warteschlange hält lokale Zustände für Wiederholungen. Der Renderer verwendet für native Operationen die Bridge. Der Main-Prozess besitzt das Desktop-Profil und den Zugriff auf Electron `safeStorage`. Erweiterungen laden ihre Engines und Modelle direkt vom gepinnten Upstream und prüfen Größe und SHA-256 vor der Nutzung.

Die Offline-Ansicht liest einen begrenzten lokalen Verlauf und gespeicherte Entwürfe. Der Live-Sync übernimmt nach Wiederverbindung. Der [Matrix-Funktionsstand](matrix-api.md) führt unterstützte und offene Abläufe. [Laufzeit und Labor](dependencies.md) beschreibt die Abhängigkeiten, [Plattformparität](parity.md) den Nachweis je Gegenstelle. Alle Dokumente stehen im [Dokumentationsindex](README.md).

## Test- und Laborprofile

Tests, Benchmarks und Live-Läufe starten Electron mit `KOALA_LAB_PROFILE=<Verzeichnis>`. Der Main-Prozess verwendet dann dieses Verzeichnis statt des normalen Benutzerprofils. Laborprofile liegen unter ignorierten Pfaden wie `.local/` oder temporären Verzeichnissen. Live-Profile für externe Konten liegen getrennt unter `.local/external-profiles/`.
