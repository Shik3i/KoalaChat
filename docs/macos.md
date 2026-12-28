# KoalaChat unter macOS

Stand 28. Dezember 2026 (v0.13.9, Zweig `improve-customization`; macOS-Release-Stand laut [Release Notes 0.13.9](release-notes/0.13.9.md): `0.13.7`). Der Workflow [macOS build](../.github/workflows/macos.yml) baut `KoalaChat-darwin-arm64.zip` automatisiert auf Apple-Silicon-Runnern und prüft den App-Start mit `scripts/smoke-desktop.mjs`; `whisper-cli-darwin-arm64.tar.gz` entsteht über [Whisper macOS](../.github/workflows/whisper-macos.yml). Die Artefakte werden bei [GitHub Releases](https://github.com/Shik3i/KoalaChat/releases) veröffentlicht (ab `v0.6.0`). Offen ist weiterhin die interaktive Abnahme auf einem physischen Mac.

## Fertiges Release herunterladen

1. `KoalaChat-darwin-arm64.zip` von [GitHub Releases](https://github.com/Shik3i/KoalaChat/releases) laden.
2. Entpacken und `KoalaChat.app` nach `/Applications` („Programme“) ziehen.
3. Beim ersten Start über *Systemeinstellungen → Datenschutz & Sicherheit → „Dennoch öffnen“* freigeben (siehe [Installieren](#installieren)).

## Selbst bauen

Auf einem Mac mit der Node-Version aus [`.node-version`](../.node-version) und den Xcode Command Line Tools (`codesign`, `plutil`, `ditto`):

```sh
npm ci
npm run dist:desktop
```

Ergebnis unter `.local/release/`: `KoalaChat-darwin-<arch>/KoalaChat.app` und `KoalaChat-darwin-<arch>.zip` mit SHA-256-Datei, für die Architektur des bauenden Rechners. Von Windows aus lässt sich das nicht bauen.

Start prüfen:

```sh
node scripts/smoke-desktop.mjs .local/release/KoalaChat-darwin-arm64/KoalaChat.app/Contents/MacOS/KoalaChat
```

Ohne Mac: Der Workflow [macOS build](../.github/workflows/macos.yml) (Actions → macOS build → Run workflow) baut auf einem GitHub-Runner, startet die App und legt ZIP und Screenshot als Artefakt ab. Er veröffentlicht kein Release.

## Installieren

Die App ist nur ad hoc signiert und nicht notarisiert. Nach dem Entpacken nach „Programme“ ziehen; Gatekeeper verlangt beim ersten Start die Freigabe unter Systemeinstellungen → Datenschutz & Sicherheit → „Dennoch öffnen“. Für eine Verteilung ohne diese Hürde braucht es ein Apple-Developer-Konto mit „Developer ID“-Zertifikat und Notarisierung.

## Unterschiede zu Windows

| Bereich | macOS |
| --- | --- |
| Menü | Eigenes Anwendungsmenü mit App, Ablage, Bearbeiten, Darstellung (Vollbild) und Fenster |
| Fenster schließen | Mit „Im Tray weiterlaufen“ bleibt die App in der Menüleiste; ein Klick aufs Dock-Symbol holt das Fenster zurück |
| Tastenkürzel | `⌘` statt `Strg`, auch in den Hinweistexten |
| Ungelesene | Zahl am Dock-Symbol |
| Bildschirm teilen | Systemauswahl, wo macOS sie bietet; sonst Freigabe „Bildschirmaufnahme“ nötig |
| Mikrofon und Kamera | macOS fragt beim ersten Zugriff |
| Tresor | Schlüssel im Schlüsselbund. Wegen der Ad-hoc-Signatur kann macOS nach jedem neuen Build erneut nach dem Zugriff fragen |
| Whisper | Läuft auf Apple Silicon mit einem aus whisper.cpp gebauten, in einem sandbox-exec-Profil gestarteten Programm (`scripts/build-whisper-macos.sh`). Auf Intel-Macs nicht verfügbar |
| Updates | Eingebauter In-App-Updater (`desktop/mac-update.cts`, `latest-manifest-darwin-arm64.json`) für beschreibbare `.app`-Bundles außerhalb von `/AppTranslocation/`; schreibgeschützte/translokierte Bundles öffnen die Release-Seite |

## Offene Abnahme auf echter Hardware

- Anmeldung, Neustart und Schlüsselbund-Abfrage
- Mikrofon, Kamera, Bildschirm teilen, Anrufe
- Benachrichtigungen, Dock-Zahl, Menüleisten-Symbol (bisher das farbige App-Symbol, kein monochromes Template)
- Systemweite Tastenkürzel, Autostart, „minimiert starten“
- Intel-Macs: ungeprüft, der Workflow baut für die Architektur des Runners (Apple Silicon)
- Die Labor-Testsuite gegen Synapse ist unter macOS nie gelaufen
