# Beiträge zu KoalaChat

## Voraussetzungen

- Git und Node.js `24.22.3` gemäß [`.node-version`](.node-version). Die Node-Distribution enthält npm `11.19.1`. Installation mit `npm ci` aus [`package-lock.json`](package-lock.json).
- Windows x64 für den primären Desktop-Pfad. [Der native Build-Schritt](scripts/build-desktop-native.mjs) erwartet `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`. Unter Linux braucht Electron einen entsperrten Secret Service oder KWallet für den Profil-Tresor.
- Laufende Docker-Engine mit Linux-Containern und Compose v2. [`compose.yaml`](compose.yaml) pinnt Synapse auf `ghcr.io/element-hq/synapse:v1.166.0`. Weitere Pins stehen unter [Laufzeit und Labor](docs/dependencies.md).

## Desktop und lokale Testkonten

Den Abschnitt [Entwicklung & lokales Labor](README.md#entwicklung--lokales-labor) ausführen. Synapse hört nur auf `127.0.0.1:8008`. `docker compose run --rm accounts` legt `alice`, `bob` und `charlie` an. Das Passwortschema `<name>-koalachat-lab` gilt ausschließlich im lokalen Labor. Beim erstmaligen verschlüsselten Senden die Geräteidentität unter **Einstellungen → Geräte** einrichten. Weitere Gerätesitzungen per SAS oder QR signieren.

`docker compose down` stoppt das Labor und erhält sein Volume. `docker compose down --volumes` löscht die Labor-Konten, Räume und Medien. Testprofile und Laufzeitdaten haben eigene Speicherorte. Playwright speichert standardmäßig keine Screenshots, Videos oder Traces.

## Prüfungen

| Aufgabe | Befehl |
| --- | --- |
| Compose-Datei auflösen | `docker compose config --quiet` |
| Build und vollständiger lokaler Testlauf | `npm run verify` |
| Typen für Renderer und Electron | `npm run typecheck` |
| Desktop bauen | `npm run build` |
| Einzelne Suite bei laufendem Labor nach dem Build | `npm run test:lab -- test/matrix-wire.spec.ts` |
| Web-Artefakt bauen | `npm run build:web` |
| Desktop paketieren | `npm run dist:desktop` |
| Lokales Release bauen (optional `-- --publish`) | `npm run release` |
| Upstreams der Desktop-Erweiterungen prüfen | `npm run test:extensions` |

`verify` kontrolliert die exakte Node-Version, startet Synapse, stellt die lokalen Konten bereit und führt Typecheck, Build und Playwright seriell aus. Der Windows-Workflow [`extension-verification.yml`](.github/workflows/extension-verification.yml) führt `npm ci`, `npm audit --audit-level=high`, Typecheck, Build und `npm run test:extensions -- --defender` aus. Die Laborsuite mit Synapse läuft nur lokal. Die Upstream-Prüfung benötigt Netzwerkzugriff.

Testläufe stören die Arbeit am selben Rechner nicht: Fenster der Testinstanzen sind unsichtbar, nehmen weder Fokus noch Mausklicks an, fehlen in der Taskleiste und bleiben stumm. Mit `KOALA_TEST_VISIBLE=1` sind sie sichtbar, etwa zur Fehlersuche. Einzelne Tests schreiben weiterhin in die echte Zwischenablage; Benchmarks laufen sichtbar.

Benchmarks starten mit `node scripts/benchmark-timeline.mjs` (optional `--check` oder `--profile`) und bei laufendem Labor mit `node scripts/benchmark-encrypted-timeline.mjs`. Messaufbau und frühere Werte stehen unter [Benchmark-Messreihen](docs/performance.md).

## Paketierung

macOS arm64 baut über [`.github/workflows/macos.yml`](.github/workflows/macos.yml) auf Apple-Silicon-Runnern inkl. Smoke-Test und wird auf GitHub Releases veröffentlicht; die interaktive Abnahme auf einem physischen Mac steht noch aus ([KoalaChat unter macOS](docs/macos.md)).

`npm run dist:desktop` baut den Desktop und legt Ordner und Archiv unter `.local/release/` ab. `-- --skip-build` verwendet einen vorhandenen Build. `-- --isolated` schreibt in ein neues Unterverzeichnis `check-*`. `-- --production` verlangt einen frischen Build sowie beide Signaturschlüssel.

| Variable | Zweck |
| --- | --- |
| `KOALA_EXTENSION_PUBLIC_KEY_FILE` | Pfad zum öffentlichen Ed25519-Schlüssel des Erweiterungskatalogs |
| `KOALA_UPDATE_PRIVATE_KEY_PEM` | Privater Ed25519-Schlüssel für das Update-Manifest, nur zusammen mit `KOALA_UPDATE_URL` |
| `KOALA_UPDATE_URL` | HTTPS-URL des Archivs ohne Zugangsdaten |

Private Schlüssel bleiben außerhalb des Repositorys und der Shell-Historie. Ohne Schlüssel entsteht ein unsigniertes Entwicklungspaket. Freigabe des Erweiterungskatalogs: [Erweiterungen](extensions/README.md#signierte-paketfreigaben). Den lokalen Pre-Push-Hook einmal pro Klon mit `git config --local core.hooksPath .githooks` aktivieren. Der Hook verlangt einen sauberen Arbeitsbaum und den ausgecheckten Commit als Push-Ziel.

Das [Live-Testprofil](lab/external-accounts/README.md) nutzt getrennte Testkonten auf einem externen Homeserver, lokale Konfiguration und persistente Testprofile. Nur mit dafür vorgesehenen Konten ausführen. Lokale Labortests prüfen KoalaChat gegen Synapse. Für Element, MAS/OIDC, physische Geräte und andere Plattformen gelten die eigenen [Abnahmekriterien](docs/parity.md).

## Häufige Startprobleme

- Bei einem Node-Versionsfehler `node -v` und `npm -v` kontrollieren und den Node-Pfad vor der Installation umstellen.
- Bei Docker-Verbindungsfehlern Engine und Zugriff auf den aktiven Docker-Kontext prüfen. Bei Portkonflikten auf `8008` zuerst klären, welcher Prozess oder welches Labor den Port belegt.
- Bei fehlendem `dist-main/main.cjs` den Desktop-Build ausführen. Bei Fehlern des Windows-x64-Helfers den oben genannten Compilerpfad prüfen.
- Bei fehlenden Raumschlüsseln Gerätevertrauen und Wiederherstellung im Testprofil prüfen. Bestehende Geräte oder Backups vor Rücksetzversuchen erhalten.

## Änderungen einreichen

Vor Änderungen [AGENTS.md](AGENTS.md) und den betroffenen Abschnitt der [Architektur](docs/architecture.md) lesen. Relevante Prüfungen ausführen und im Pull Request Plattform, Befehle, Ergebnisse und offene Abnahmefälle nennen. Die [PR-Vorlage](.github/pull_request_template.md) fragt diese Punkte ab. Der [Dokumentationsindex](docs/README.md) zeigt, welche Dokumente aktuelle Anleitung, Plan oder datierter Bericht sind. Bei Änderungen an Anleitungen die relativen Links und Befehle prüfen. Zugangsdaten, Exportdateien und lokale Testprofile außerhalb des Git-Bestands halten. Sicherheitslücken über den unter [SECURITY.md](SECURITY.md) beschriebenen Weg melden.
