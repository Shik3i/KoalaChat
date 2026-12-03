# KoalaChat

Eigenständiger Matrix-Client mit Electron-Desktop. Der Windows-Desktop ist das erste Ziel für Entwicklung und Abnahme. Für Desktop gibt es lokale Synapse-Tests und einzelne Live-Tests. Die vollständige Produktions- und Geräteabnahme steht aus. Der Web-Build ist experimentell. Android ist geplant.

Der Desktop enthält verschlüsselte Direktchats und Gruppen, Geräteverifizierung und Schlüsselwiederherstellung, Medien und Sprachnachrichten, lokale Verlaufssuche und eine Offline-Sendewarteschlange. Weitere Funktionen und Grenzen stehen in der [Desktop-Funktionsübersicht](docs/desktop-features.md).

## Schnellstart unter Windows

Git, Node.js `24.22.3` aus [`.node-version`](.node-version) mit npm und Docker mit Compose v2 installieren. Der Windows-x64-Build benötigt den .NET-Framework-Compiler `csc.exe`. Details und Fehlerbehebung stehen im [Contributor-Einstieg](CONTRIBUTING.md).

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
- [Plattformparität und Abnahme](docs/parity.md), [Implementierungsplan](docs/implementation-plan.md) und [Benchmark-Messreihen](docs/performance.md)
- [Alle Dokumente mit Stand](docs/README.md), darunter Roadmap und datierte Audits
- [Sicherheitsmeldungen](SECURITY.md) und [Apache-2.0-Lizenz](LICENSE)
