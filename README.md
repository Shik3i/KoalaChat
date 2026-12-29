# KoalaChat

[![Release](https://img.shields.io/github/v/release/Shik3i/KoalaChat?include_prereleases&label=release)](https://github.com/Shik3i/KoalaChat/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64-lightgrey)](#installation)
[![Node](https://img.shields.io/badge/node-26.15.1-3c873a?logo=node.js&logoColor=white)](.node-version)

Eigenständiger Matrix-Client mit Electron-Desktop für **Windows (x64)** und **macOS (Apple Silicon)**. Vorab-Releases (Alpha) stehen direkt über [GitHub Releases](https://github.com/Shik3i/KoalaChat/releases) bereit. Der Web-Build ist experimentell; Android ist geplant.

Der Desktop bietet verschlüsselte Direktchats und Gruppen, Geräteverifizierung und Schlüsselwiederherstellung, Medien und Sprachnachrichten, verschlüsselte 1:1- und Gruppenanrufe (inkl. MatrixRTC / Element Call), lokale Verlaufssuche, Offline-Sendewarteschlange, Streaming-Raumstatistiken, optionales lokales Whisper & OCR sowie einen optionalen KI-Arbeitsbereich. Alle Funktionen und Grenzen stehen in der [Desktop-Funktionsübersicht](docs/desktop-features.md).

## Installation

Die aktuellen Vorab-Releases lassen sich direkt von [GitHub Releases](https://github.com/Shik3i/KoalaChat/releases) herunterladen:

- **Windows (x64):**
  - `KoalaChat-Setup-x64.exe` — Installer pro Benutzer (`%LOCALAPPDATA%\Programs\KoalaChat`) mit optionalen signierten Updates.
  - `KoalaChat-win32-x64.zip` — Portable Variante ohne Installation.
  - Hinweis: Windows-Releases sind derzeit noch nicht mit einem Code-Signing-Zertifikat signiert, weshalb Windows SmartScreen beim ersten Start warnen kann. Die Echtheit lässt sich über die `.sha256`-Prüfsummen sowie das Ed25519-Manifest (`latest-manifest.json` + `koalachat-update-public.pem`) prüfen; Details stehen in [Desktop-Release](docs/release.md).
- **macOS (Apple Silicon / arm64):**
  - `KoalaChat-darwin-arm64.zip` herunterladen, entpacken und `KoalaChat.app` in den Ordner **Programme** (`/Applications`) ziehen.
  - Hinweis: Die App ist ad hoc signiert und nicht notarisiert; beim ersten Start ist eine Freigabe über *Systemeinstellungen → Datenschutz & Sicherheit → „Dennoch öffnen“* nötig. Details und offene Hardware-Abnahme stehen unter [KoalaChat unter macOS](docs/macos.md).

## Entwicklung & lokales Labor

Für die Entwicklung und eigene Builds: Git, Node.js `26.15.1` aus [`.node-version`](.node-version) mit npm und Docker mit Compose v2 installieren. Der Windows-x64-Build benötigt zusätzlich den .NET-Framework-Compiler `csc.exe`. Details und Fehlerbehebung stehen im [Contributor-Einstieg](CONTRIBUTING.md).

```powershell
git clone https://github.com/Shik3i/KoalaChat.git
cd KoalaChat
npm ci
docker compose up -d --wait synapse
docker compose run --rm accounts
npm run build
npm start
```

Homeserver `http://127.0.0.1:8008`, Benutzer `alice`, Laborpasswort `alice-koalachat-lab`. Für weitere Geräte und Gruppen gibt es auch `bob` und `charlie`. Nach dem Beenden der App führt `npm run verify` Typecheck, Desktop-Build und Labortests aus.

## Weiterarbeiten

- [Beiträge, Voraussetzungen und Prüfungen](CONTRIBUTING.md)
- [Repository-Regeln für Coding-Agenten](AGENTS.md)
- [Architektur](docs/architecture.md) und [Matrix-Funktionsstand](docs/matrix-api.md)
- [KoalaChat unter macOS](docs/macos.md), [Desktop-Release](docs/release.md) und [Netzwerkverbindungen](docs/network-connections.md)
- [Erweiterungen](extensions/README.md) und [Community-Erweiterungen entwickeln](docs/community-extensions.md)
- [Plattformparität und Abnahme](docs/parity.md), [Implementierungsplan](docs/implementation-plan.md) und [Benchmark-Messreihen](docs/performance.md)
- [Alle Dokumente mit Stand](docs/README.md), darunter Roadmap und datierte Audits
- [Sicherheitsmeldungen](SECURITY.md) und [Apache-2.0-Lizenz](LICENSE)
