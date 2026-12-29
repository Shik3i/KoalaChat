<div align="center">

<img src="public/brand/icon-192.png" alt="KoalaChat Icon" width="128" height="128" />

# KoalaChat

**Eigenständiger, datenschutzfreundlicher Matrix-Client für Desktop (Windows & macOS) und experimentelles Web.**

Ende-zu-Ende-verschlüsselte Chats · MatrixRTC / Element Call · Lokale Suche · Optionales Whisper, OCR & lokales KI-Panel

[![Release](https://img.shields.io/github/v/release/Shik3i/KoalaChat?include_prereleases&label=Release)](https://github.com/Shik3i/KoalaChat/releases/latest)
[![License](https://img.shields.io/badge/Lizenz-Apache--2.0-blue.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/Plattform-Windows%20x64%20%7C%20macOS%20arm64-lightgrey)](#installation)
[![Node](https://img.shields.io/badge/Node.js-26.15.1-3c873a?logo=node.js&logoColor=white)](.node-version)
[![Matrix](https://img.shields.io/badge/Protokoll-Matrix-000000?logo=matrix&logoColor=white)](https://matrix.org)

[Installation](#installation) · [Features](#highlights) · [Entwicklung](#entwicklung--lokales-labor) · [Erweiterungen](#erweiterungen--community) · [Dokumentation](docs/README.md) · [Beitragen](CONTRIBUTING.md)

</div>

---

## Über KoalaChat

KoalaChat ist ein unabhängiger Open-Source-Matrix-Client ohne Telemetrie, ohne Werbung und ohne aufgezwungene Cloud-Dienste. Der Desktop-Client nutzt Electron mit strikter Prozess-Isolation (sandboxed Renderer ohne Node-Integration), speichert lokale Zustände verschlüsselt über `safeStorage` und blockiert unverschlüsseltes Senden standardmäßig per Wire-Guard.

- **Primäre Plattformen:** Windows (`x64`) und macOS (`Apple Silicon / arm64`) als Vorab-Releases (Alpha).
- **Web-Build:** experimentell (`Dockerfile.web`, PWA-Shell).
- **Android:** geplant nach Web-Freigabe ([Plattformparität](docs/parity.md)).

## Highlights

| Bereich | Was KoalaChat mitbringt |
| :--- | :--- |
| **Verschlüsselter Alltag** | DMs, Gruppen, Spaces, Threads, Antworten, Bearbeiten, Löschen, Reaktionen, E2EE-Umfragen, Checklisten (`/todo`), Raum-Notizen, Standorte, Spoiler-Medien, Offline-Warteschlange & zentraler Entwürfe-Überblick |
| **Sicherheit & Privatsphäre** | Cross-Signing (SAS/QR), Secret Storage, Wire-Guard gegen unverschlüsselte Sende-Events, Anti-Screenshot-Schutz (`setContentProtection`), `forceTurnRelay`, Proxy-Konfiguration, EXIF-/Metadaten-Stripping, Link-Sicherheitswarnung & App-PIN (`Strg+L`) |
| **Sprache, Video & Gaming** | Verschlüsselte 1:1- und Gruppenanrufe (inkl. MatrixRTC / Element Call mit Medien-E2EE), Pro-Teilnehmer-Lautstärke & Local Mute, Mikrofon-Gain, In-Game Voice Overlay (Ebene 1), globale Voice-Hotkeys & lokales Live-Diktat |
| **Lokale Suche & KI** | Verschlüsselte Volltext- & natürliche Suchsyntax, optionale lokale Bedeutungssuche (int8-Vektoren), Streaming-Raumstatistiken im Web Worker, optionales lokales Whisper, OCR (WASM), kuratierter Modell-Katalog & privates KI-Panel (`@ki`) |
| **Anpassbarkeit** | 19 Farbpaletten (inkl. OLED & 3 Farbenblinden-Paletten), 10 Design-Packs, 8 Einstellungsseiten, eigene Hintergründe (global & pro Raum), eigene Sounds, 10 einzeln anpassbare Animations-Kategorien, opt-in Custom CSS & Layout-/Tonprofile |
| **Erweiterungen** | Signierter Erweiterungskatalog (`schemaVersion: 2`), prüfsummengeprüfte & fortsetzbare Downloads (`Range`-Resume, Retries, MB/s, `statfs`), getrennte Update-Prüfung/Installation & sicheres `ExtensionHost`-Interface |

Eine vollständige Übersicht mit allen Details und Grenzen steht in der [Desktop-Funktionsübersicht](docs/desktop-features.md).

## Installation

Aktuelle Vorab-Releases gibt es unter [GitHub Releases](https://github.com/Shik3i/KoalaChat/releases):

- **Windows (x64)**
  - `KoalaChat-Setup-x64.exe` — Installer pro Benutzer (`%LOCALAPPDATA%\Programs\KoalaChat`) mit signierten In-App-Updates.
  - `KoalaChat-win32-x64.zip` — Portable Variante ohne Installation (mit `data/`-Ordner oder `portable.flag` neben der `.exe` vollständig lokal).
  - *Hinweis:* Derzeit noch ohne Authenticode-Zertifikat, daher kann Windows SmartScreen warnen. Echtheit lässt sich über `.sha256` und das Ed25519-signierte `latest-manifest.json` prüfen ([Desktop-Release](docs/release.md)).
- **macOS (Apple Silicon / arm64)**
  - `KoalaChat-darwin-arm64.zip` herunterladen, entpacken und `KoalaChat.app` nach **Programme** (`/Applications`) ziehen.
  - *Hinweis:* Ad hoc signiert und nicht notarisiert; beim ersten Start über *Systemeinstellungen → Datenschutz & Sicherheit → „Dennoch öffnen“* freigeben ([KoalaChat unter macOS](docs/macos.md)).

## Entwicklung & lokales Labor

**Voraussetzungen:** Git, Node.js `26.15.1` ([`.node-version`](.node-version)), Docker mit Compose v2 sowie auf Windows x64 den .NET-Framework-Compiler `csc.exe`. Details stehen im [Contributor-Einstieg](CONTRIBUTING.md).

```powershell
git clone https://github.com/Shik3i/KoalaChat.git
cd KoalaChat
npm ci
docker compose up -d --wait synapse
docker compose run --rm accounts
npm run build
npm start
```

| Labor-Dienst | Wert |
| :--- | :--- |
| Homeserver | `http://127.0.0.1:8008` |
| Testkonten | `alice`, `bob`, `charlie` |
| Passwortschema | `<name>-koalachat-lab` *(nur lokal)* |
| Vollständige Prüfung | `npm run verify` *(Node `26.15.1`, Synapse + Typecheck + Build + Playwright + Benchmark)* |

Den lokalen Pre-Push-Hook aktivierst du einmalig mit `git config --local core.hooksPath .githooks`. Reine `.md`-Pushes nutzen einen schnellen `git diff --check`-Pfad.

## Erweiterungen & Community

Große optionale Pakete (Sprach-, KI- & Rauschunterdrückungs-Modelle, optionale Schriften, Emoji-Sets) werden **nicht** fest in den Standard-Installer eingebettet, sondern opt-in, prüfsummengeprüft und mit Lizenzdateien ausgeliefert.

- [Erweiterungen & signierter Katalog](extensions/README.md) — Whisper, OCR, Mini-LLM und Richtlinie für große Pakete
- [Community-Erweiterungen entwickeln](docs/community-extensions.md) — 5-Schritte-Guide, `ExtensionHost`-API (`composerActions`, `onEnable`/`onDisable`, `apiVersion: 1`) & deklarative Asset-Packs (`src/asset-pack.ts`)
- Vorlagen im Repo: [QR-Codes](src/extensions/qr-code/README.md) · [Lesbarkeits-Schriften (opt-in)](src/extensions/accessibility-fonts/README.md)

## Projektstruktur

```text
KoalaChat/
├── desktop/          # Electron Main, Preload, IPC, Tresor, Updater, Overlay & Erweiterungen
├── src/              # Sandboxed Renderer, Matrix-Connector, UI, Profile & mitgelieferte Extensions
├── extensions/       # Signierter Erweiterungskatalog & reproduzierbarer OCR-WASM-Kern
├── locales/          # Übersetzungen (de, en)
├── public/           # Marken-Assets, Icons, Koala-Sprites, AudioWorklets & Lizenztexte
├── lab/              # Lokales Synapse-Labor & Kontenhelfer
├── scripts/          # Build-, Verify-, Release-, Signatur- & Benchmark-Skripte
├── test/             # Parallele Unit-Suite (`unit`) & Electron-/Synapse-Suiten (`lab-*`)
└── docs/             # Aktuelle Anleitungen, Roadmaps, Release Notes & datierte Audits
```

## Dokumentation

- **Einstieg & Betrieb:** [Dokumentationsindex](docs/README.md) · [Architektur](docs/architecture.md) · [Matrix-Funktionsstand](docs/matrix-api.md) · [Netzwerkverbindungen](docs/network-connections.md) · [Laufzeit & Abhängigkeiten](docs/dependencies.md) · [Release-Ablauf](docs/release.md)
- **Planung & Änderungen:** [Änderungsverlauf](CHANGELOG.md) · [Plattformparität & Abnahme](docs/parity.md) · [Feature-Roadmap](docs/feature-roadmap-2026-12-29.md)
- **Community & Governance:** [Mitwirken](CONTRIBUTING.md) · [Verhaltenskodex](CODE_OF_CONDUCT.md) · [Sicherheit](SECURITY.md) · [Agenten-Regeln](AGENTS.md)

## Sicherheit & Lizenz

Sicherheitslücken bitte **nicht öffentlich**, sondern privat über [GitHub Security Advisories](https://github.com/Shik3i/KoalaChat/security/advisories/new) melden ([SECURITY.md](SECURITY.md)).

### Release-Verifikation

Der macOS-Build (`KoalaChat-darwin-arm64.zip`) entsteht in GitHub Actions und trägt eine signierte [Artifact Attestation](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations):

```bash
gh attestation verify KoalaChat-darwin-arm64.zip -R Shik3i/KoalaChat
```

Windows-Installer und -ZIP werden lokal mit `npm run release` gebaut und haben keine Attestation; der CI-Fallback (`Desktop release`, nur von Hand auf einem `v*`-Tag) attestiert sie.

Veröffentlicht unter der [Apache-2.0-Lizenz](LICENSE).
