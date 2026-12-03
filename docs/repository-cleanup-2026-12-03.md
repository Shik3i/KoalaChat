# Repository-Hygiene am 3. Dezember 2026

Ausgangsbasis war `main` auf `9adb665db68d53b8bc69326dc2ab612fb1767f4d` mit `origin` auf [Shik3i/KoalaChat](https://github.com/Shik3i/KoalaChat). Die Prüfung lief in zwei Durchgängen am Nachmittag und Abend. Im Arbeitsbaum lagen umfangreiche Desktop-, Test-, Dokumentations- und Erweiterungsänderungen anderer Arbeitsstränge, darunter ein paralleler Deep Audit. Diese Änderungen blieben unberührt. Bestandszahlen beziehen sich auf den Index, Größen auf die ausgecheckten Dateien beim zweiten Durchgang. Quellcode wurde gruppenweise anhand von Einstiegspunkten, Abhängigkeiten, Build und Tests bewertet. Eine Zeilenprüfung der Implementierung gehörte nicht zu dieser Hygieneprüfung.

## Bestand und Abdeckung

| Bereich | Getrackt | Bytes | Bewertung |
| --- | ---: | ---: | --- |
| Wurzel | 15 | 88.155 | Behalten: Lizenz, npm-Manifest und einziges Lockfile, Build-/Test-Konfiguration, Node-Pin, Attribute, Ignore-Regeln, Compose und Web-Dockerfile. README, Security aktualisiert. |
| `.githooks/` | 1 | 582 | Behalten: Pre-Push-Gate für sauberen Arbeitsbaum und `npm run verify`. LF-Regel in `.gitattributes` bleibt dafür nötig. |
| `desktop/` | 6 | 82.446 | Behalten: Electron Main, Preload, Profil, App-Icon, KI-IPC und Updateverifikation. |
| `docs/` | 5 | 54.047 | Aktualisieren: Matrix-Stand, Parität, Implementierungsplan und Messreihen nach Stand gekennzeichnet. Dependency-Pins mit `package.json` abgeglichen. |
| `lab/` | 6 | 6.876 | Behalten und aktualisieren: Synapse-Konfiguration, Kontenhelfer, Web-nginx, Live-Anleitung und neutralisierte Kontenvorlagen. |
| `scripts/` | 5 | 58.233 | Behalten: Benchmarks, Paketierung, Live-Test und Verify als dokumentierte Einstiegspunkte. |
| `src/` | 42 | 708.992 | Behalten: Build- und Laufzeitbestand des Renderers. |
| `test/` | 19 | 258.531 | Behalten: Playwright-Suiten und Web-Harness. |
| **Summe** | **99** | **1.257.862** | **8 getrackte Markdown-Dateien**, zusätzlich 13 ungetrackte Markdown-Dateien im Arbeitsbaum gelesen oder auf Kopfzeilen, Stand und Verweise geprüft. Keine getrackte Datei gelöscht. |

Ungetrackt und nicht ignoriert lagen 55 Dateien mit 2.262.242 Bytes: `.github/`, `extensions/` mit OCR-WASM-Kern (1.726.099 Bytes), `locales/`, `public/`, neue Desktop-, Renderer- und Testmodule sowie neue Dokumente. Sie gehören zur laufenden Arbeit und wurden als Bestand bewertet. Im Index und unter den ungetrackten Dateien lagen keine Build-Archive, Modelle oder Binärpakete außer dem reproduzierbar dokumentierten OCR-Kern ([Rezept und SHA256SUMS](../extensions/README.md#ocr)). Die Lizenztexte für Tesseract und Leptonica liegen unter `public/licenses/` und werden in Desktop- und Web-Build ausgeliefert. `LICENSE` enthält Apache-2.0. Eine `NOTICE` gibt es nicht.

Für Dokumente gilt die Einteilung im neuen [Dokumentationsindex](README.md): aktuelle Anleitungen, Pläne und datierte Berichte. Historische Audits und Messreihen wurden nicht umgeschrieben. Ihr Status steht im Index.

## Änderungen

| Pfad | Aktion | Grund und verifizierte Auswirkung |
| --- | --- | --- |
| [README.md](../README.md), [Desktop-Funktionsübersicht](desktop-features.md) | Zusammenführen | Einstieg auf Plattformstatus, Schnellstart und ersten Test konzentriert. Die ausführliche Funktionsliste liegt in der Übersicht. Stichproben gegen den Code bestätigt: 25 MiB Anhangsgrenze, 32 MiB Warteschlange, 40 Nachrichten und 4 MiB Offline-Cache, bis zu acht Gruppenanrufteilnehmer. |
| [docs/README.md](README.md) | Neu | Roadmap, drei Audits, Gestaltungsleitfaden und dieser Bericht waren vom README aus nicht erreichbar. Jetzt mit Datum und Status verlinkt. |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Ergänzen | Voraussetzungen, Labor, Prüfungen, CI-Umfang, Benchmarks und Paketierung mit `--skip-build`, `--isolated`, `--production` und den drei `KOALA_*`-Signaturvariablen. Flags und Variablen in `scripts/package-desktop.mjs` nachgeprüft. |
| [AGENTS.md](../AGENTS.md) | Ergänzen | Dokumentationsindex, parallele Agenten, verbotene Git-Eingriffe, `.local/` als Artefaktort und Umgang mit datierten Berichten. |
| [Architektur](architecture.md) | Aktualisieren | Fehlende Module für Tresor, Erweiterungskatalog, Downloads, Whisper, OCR, Anrufe, Geräte, Sprache und Paketierung ergänzt. `KOALA_LAB_PROFILE` anhand von `desktop/main.cts` beschrieben. |
| [Implementierungsplan](implementation-plan.md) | Aktualisieren | „GitHub Actions bleibt deaktiviert“ widersprach dem neuen Workflow. Jetzt mit Workflow und abgeschaltetem Actions-Status beschrieben. |
| [Benchmark-Messreihen](performance.md) | Kennzeichnen | Überschrift „Aktuelle Audit-Messung“ datiert und auf spätere Messungen verwiesen. Messwerte unverändert. |
| [Matrix-API](matrix-api.md), [Parität](parity.md) | Aktualisieren und historisch kennzeichnen | Implementierter Umfang aktuell, frühere Bestandsaufnahme vom 29. November als historisch markiert. |
| [SECURITY.md](../SECURITY.md) | Aktualisieren | Android Keystore als Plan ausgewiesen. Meldekanal bleibt offen, siehe unten. |
| [Live-Testkonten](../lab/external-accounts/README.md), `accounts.example.json`, `accounts.example.csv` | Aktualisieren | Kontenanzahl je Modus und `KOALA_TEST_EXTENSION_UPSTREAMS=1` anhand von `scripts/test-external.mjs` dokumentiert. Persönliche Bezeichnung in den Vorlagen durch `external-lab` ersetzt. Das Skript liest die Server-ID nicht. JSON bleibt gültig. |
| [Dockerfile.web](../Dockerfile.web) | Aktualisieren | Build-Kontext enthält Übersetzungen, Vite-Konfiguration, Markenbilder, Lizenztexte und OCR-Laufzeit. Container-Build und Start verifiziert. |
| [.github/pull_request_template.md](../.github/pull_request_template.md) | Neu | Fragt Plattform, Befehle, Ergebnisse, offene Abnahme und sensible Dateien ab, passend zu CONTRIBUTING. |
| [.github/ISSUE_TEMPLATE/](../.github/ISSUE_TEMPLATE/fehler.yml), [CODEOWNERS](../.github/CODEOWNERS), [dependabot.yml](../.github/dependabot.yml) | Neu | Fehler- und Funktionsformular mit Hinweis auf den privaten Meldeweg. Standardverantwortung `@Shik3i`. Dependabot für npm wöchentlich (höchstens 5 PRs, Dev-Abhängigkeiten gruppiert), GitHub Actions und Compose-Image monatlich. Verwendete Labels `bug` und `enhancement` existieren. |
| [.gitattributes](../.gitattributes) | Aktualisieren | `* text=auto eol=lf` und Binärregeln für Bilder, WASM und Sprachmodelle. Der Index war bereits vollständig LF, `git add --renormalize` ist daher nicht nötig. Die Anzahl geänderter getrackter Dateien blieb gleich, Arbeitsbaumdateien wurden nicht umgeschrieben. CRLF-Kopien werden beim nächsten Hinzufügen zu LF. |
| `lab/external-accounts/accounts.example.csv` | Entfernen | Wird vom Live-Skript nicht gelesen und duplizierte die JSON-Vorlage. Einziger Verweis in der Kontenanleitung entfernt. 330 Bytes. |
| [SECURITY.md](../SECURITY.md) | Aktualisieren | Meldeweg über private GitHub Security Advisories, nach Aktivierung im Repository. |

## Größe und Altlasten

| Größte getrackte Dateien im Arbeitsbaum | Bytes | Zweck |
| --- | ---: | --- |
| `src/main.ts` | 182.860 | Renderer-Einstieg |
| `test/desktop.spec.ts` | 95.715 | Desktop-Integration |
| `src/matrix.ts` | 90.992 | Matrix-Connector |
| `package-lock.json` | 68.680 | Gesperrte Paketauflösung |
| `src/settings.ts` | 68.112 | Einstellungen |
| `src/workspace.ts` | 56.167 | Arbeitsbereich |
| `src/style.css` | 52.764 | Oberflächenstile |
| `desktop/main.cts` | 50.632 | Electron Main und IPC |

Durch Dateientfernungen eingespart: **330 Bytes** (CSV-Kontenvorlage). Alle übrigen getrackten Dateien haben einen Bezug in Build, Tests, Skripten, Compose, Hook oder Dokumentation.

Historie: `git rev-list --all --objects` mit `git cat-file --batch-check` ergab **648 eindeutige erreichbare Blobs mit 13.357.274 unkomprimierten Bytes**, davon 507 Blobs mit 9.319.347 Bytes über `main`. Der Rest ist nur über vier lokale `refs/codex/turn-diffs/checkpoints/*` erreichbar. Der größte erreichbare Blob ist `extensions/ocr-runtime/ocr.wasm` mit 1.726.099 Bytes, ebenfalls nur über diese lokalen Refs. `git count-objects -vH` meldete 1.257 lose Objekte mit 6,47 MiB und keine Packs. Die Historie auf GitHub ist davon nicht betroffen. `git rev-list --all --count` ergab 60 Commits.

Lokale, ignorierte Artefakte unter `.local/` belegen laut `du -sh` 5,0 GiB (zum Vergleich `node_modules/` 992 MiB, `dist/` 12 MiB). Sie umfassen Release-Pakete (`.local/release/`, darunter `KoalaChat.exe` mit 250.417.152 Bytes und ein ZIP mit bis zu 173.975.728 Bytes), eine Speicherspur `remediation-memory-trace.json` mit 236.530.499 Bytes, OCR-Sprachdaten, Whisper-Prüfstände, Screenshots, Logs, Benchmarks, Testprofile und eine portable Node-Distribution. `git check-ignore -v` bestätigte die Regeln für `.local/`, `dist/`, `dist-main/`, `test-results/`, `extensions/catalog-public.pem` und `lab/external-accounts/accounts.local.json`. Lokale Konten- und Profildateien wurden nicht geöffnet.

Geheimnisse: Ein Musterscan nach Privatkey-Headern sowie GitHub-, AWS-, Slack-, Google-, OpenAI-ähnlichen und Synapse-Tokenformaten lief über den Index, alle erreichbaren Commits und den nicht ignorierten Arbeitsbaum. Alle drei Läufe endeten ohne Treffer (Exit 1). Die getrackten Kontenvorlagen enthalten nur `CHANGE_ME` und `example.org`. `lab/homeserver.yaml` enthält ein festes `registration_shared_secret` für das lokale Labor. Synapse ist nur an `127.0.0.1:8008` gebunden. Der Wert ist als Laborwert gekennzeichnet und kein Produktionsgeheimnis. Der Musterscan erkennt beliebige Passwörter und vertrauliche Exporte ohne eindeutiges Format nicht.

## GitHub

Mit `gh` sichtbar: öffentliches Repository, Standardbranch `main`, Issues aktiviert, Lizenz Apache-2.0 erkannt. Remote gibt es nur `refs/heads/main` auf `9adb665`, keine Tags und keine Releases. `gh workflow list --all` ist leer, weil `.github/` noch nicht gepusht ist. Ausgangszustand: Actions deaktiviert, kein Branchschutz, keine Rulesets, Private Vulnerability Reporting deaktiviert.

Auf ausdrückliche Anweisung des Repository-Besitzers am Abend geändert und per API zurückgelesen:

| Einstellung | Neuer Wert |
| --- | --- |
| `actions/permissions` | `enabled: true`, `allowed_actions: selected`, `sha_pinning_required: true` |
| `actions/permissions/selected-actions` | Nur GitHub-eigene Actions |
| `actions/permissions/workflow` | Standard-Token nur lesend, keine PR-Freigabe durch Workflows |
| `private-vulnerability-reporting` | `enabled: true` |
| `vulnerability-alerts` | Aktiviert (HTTP 204) |
| Ruleset „main schützen“ (ID 28682871) | Für den Standardbranch aktiv: Löschen und Force-Push verboten, keine Ausnahmen. Keine Pflicht-Reviews und keine Pflichtchecks, weil direkt auf `main` gepusht wird. |

Der Workflow `extension-verification.yml` nutzt eine per SHA gepinnte `actions/checkout`-Version, lädt Node aus `.node-version` mit SHA-256-Prüfung und ruft nur vorhandene npm-Skripte auf. Er benötigt Windows mit `csc.exe` (auf `windows-latest` vorhanden) und Netzwerkzugriff. Die Synapse-Laborsuite ist darin bewusst nicht enthalten.

## Neuer Einstieg

1. [README](../README.md): Plattformstatus, Schnellstart, Laborkonto, erster Testlauf.
2. [CONTRIBUTING](../CONTRIBUTING.md): Voraussetzungen, Labor gegen Live-Server, Prüfbefehle, Paketierung, Fehlerbilder, Beitragsablauf.
3. [Architektur](architecture.md): Prozessgrenzen und Zuständigkeiten je Modul.
4. [AGENTS](../AGENTS.md): Zusatzregeln für Coding-Agenten.
5. [Dokumentationsindex](README.md): Funktionsstand, Pläne und datierte Audits.

## Verifikation

Zweiter Durchgang mit `.local/node-v24.22.3-win-x64` im Pfad (`node -v` → `v24.22.3`, `npm.cmd -v` → `11.19.1`):

| Befehl | Ergebnis |
| --- | --- |
| `git diff --check` | Exit 0. Nur CRLF-Hinweise von `core.autocrlf=true`. |
| `git ls-files -d` | Nur `lab/external-accounts/accounts.example.csv` (beabsichtigt) |
| `node .local/repository-cleanup-2026-12-03/check-links.mjs` | Exit 0, 21 Markdown-Dateien, 154 relative Links inklusive Anker, 0 Fehler. Erfasst einfache Inline-Links. |
| `docker compose config --quiet` | Exit 0 |
| `npm.cmd run typecheck` | Exit 0 |
| `npx.cmd playwright test --list` | Exit 0, 51 Tests in 25 Dateien |
| `npx.cmd playwright test test/matrix-wire.spec.ts test/qr-image-size.spec.ts test/message-split.spec.ts test/matrix-edits.spec.ts` | Exit 0, 7 bestanden |
| `docker build -f Dockerfile.web -t koalachat-web:cleanup-check .` | Exit 0 |
| Container auf `127.0.0.1:18080`, `curl` auf `/`, `/brand/icon.png`, `/brand/mascot.webp`, `/licenses/tesseract.txt` | Jeweils HTTP 200. Container gestoppt und Image entfernt. |
| `node -e "JSON.parse(...)"` für `accounts.example.json` | Exit 0 |
| `gh repo view`, `gh api …/branches`, `…/branches/main/protection`, `…/rulesets`, `…/actions/permissions`, `…/private-vulnerability-reporting`, `gh release list`, `gh workflow list --all`, `git ls-remote origin` | Ergebnisse wie unter GitHub beschrieben. Branchschutz antwortet mit HTTP 404 „Branch not protected“. |

Aus dem ersten Durchgang (isolierte Kopie): `npm run build` Exit 0, Vite-Build mit den Dockerfile-Eingaben Exit 0, `npm ci` Exit −4048 (`EPERM` bei `node_modules\@types` in der Kopie).

Nicht ausgeführt: frischer Clone mit `npm ci`, `npm run build` im gemeinsamen Arbeitsbaum (um `dist/` und `dist-main/` des parallelen Audits nicht zu überschreiben), `npm start`, `docker compose run --rm accounts`, vollständiges `npm run verify`, Live-Tests, Paketierung und `npm run test:extensions`. Das Synapse-Labor lief bereits und blieb unverändert.

## Offene Entscheidungen

Umgesetzt am Abend: Actions aktiviert, Ruleset für `main`, privater Meldeweg, Dependabot-Alerts, Dependabot-Konfiguration, Issue-Vorlagen, CODEOWNERS, LF-Regel und Entfernung der CSV-Vorlage. Offen bleibt:

- **Workflow als Pflichtcheck.** Erst sinnvoll, wenn Änderungen über Pull Requests laufen. Pflichtchecks würden direkte Pushes auf `main` blockieren. Fehlt: Entscheidung für einen PR-basierten Ablauf.
- **Lokale Artefakte unter `.local/` (5,0 GiB).** Release-Pakete, eine 236-MB-Speicherspur und Testprofile sind ignoriert. Release-Pakete lassen sich mit `npm run dist:desktop` neu erzeugen. Fehlt: Bestätigung der Besitzer, welche Rohdaten der Audits noch gebraucht werden. Löschen ist endgültig.
- **Lokale Codex-Refs.** Vier `refs/codex/turn-diffs/checkpoints/*` halten 141 zusätzliche Blobs fest. Fehlt: Bestätigung, dass das Werkzeug sie nicht mehr braucht. Nur lokal, nicht auf GitHub.
- **Herkunft der Markenbilder.** `public/brand/icon.png` und `mascot.webp` haben keinen Herkunftsnachweis. Fehlt: Angabe von Urheber und Lizenz.
- **History-Rewrite und Rotation.** Kein Kandidat gefunden. Ein späterer Fund wäre getrennt nach Arbeitsbaum, erreichbarer Historie und GitHub zu behandeln.
