# KoalaChat

Eigenständiger Matrix-Client. Erster Meilenstein ist ein Electron-Desktop-Durchstich mit einem lokalen Synapse-Homeserver.

## Lokal starten

Voraussetzungen sind die Node.js-Version aus `.node-version`, das mitgelieferte npm und eine laufende Docker-Engine mit Compose. Unter Linux benötigt Electron einen entsperrten Secret-Service- oder KWallet-Schlüsselspeicher.

```powershell
npm ci
docker compose up -d synapse
docker compose run --rm accounts
npm run build
npm start
```

Im Anmeldefeld `http://127.0.0.1:8008` als Homeserver eintragen. Für manuelle Tests heißen die Konten `alice`, `bob` und `charlie`. Das Passwortschema ist `<name>-koalachat-lab`. Jede frische Anmeldung erzeugt eine neue Gerätesitzung. Automatisierte Läufe verwenden eigene Matrix-Konten und getrennte Electron-Profile pro Gerät.

Unter **Einstellungen → Geräte** richtet das erste Gerät eines Kontos die Geräteidentität ein. Weitere Geräte werden von einer bestehenden Sitzung per Schlüsselvergleich oder QR-Code signiert. KoalaChat teilt neue Raumschlüssel mit Geräten, die vom jeweiligen Konto signiert wurden. [Matrix SDK Device Isolation](https://matrix-org.github.io/matrix-js-sdk/classes/crypto-api.OnlySignedDevicesIsolationMode.html)

Der Laborserver bindet nur an Loopback, verwendet eine eigene SQLite-Datenbank und hält Daten in einem Compose-Volume. `docker compose down` beendet das Labor. `docker compose down --volumes` löscht zusätzlich die lokalen Konten, Räume und Medien.

## Prüfen

```powershell
git config --local core.hooksPath .githooks
npm run verify
```

`npm run verify` prüft und startet das lokale Labor, stellt die Konten bereit, baut den Desktop-Client und führt die End-to-End-Tests aus. Der versionierte Pre-Push-Hook führt denselben Befehl lokal bei jedem Push aus. Er prüft den ausgecheckten Commit und verlangt ein sauberes Arbeitsverzeichnis. Neue Klone aktivieren den Hook einmalig mit dem obigen Git-Befehl.

Einzelne Prüfungen bei bereits gestarteter Laborumgebung

```powershell
docker compose config --quiet
npm run typecheck
npm run build
npm run test:lab
```

Der Desktop-Test startet den gebauten Electron-Client, bedient die Oberfläche und lässt die Matrix-Anfragen über ein lokales Relay zu Synapse laufen. Das Relay verwirft eine erfolgreiche Sendeantwort und liefert beim ersten Upload einen Fehler aus. Testprofile sind temporär. Fotos, Videos und Traces bleiben ausgeschaltet.

Lokale Build-Werkzeuge, Benchmark-Ausgaben, Diagnosedaten und SBOMs können unter `.local/` liegen. `lab/.element-cache/` ist für die Element-Web-Gegenstelle vorgesehen.

Am 28. November 2026 unter Windows geprüft. Compose-Konfiguration, wiederholte Kontobereitstellung, Typecheck, Build und Electron-End-to-End-Test bestanden. Bob erhielt die formatierte Nachricht nach Wiederholung mit derselben Transaktions-ID genau einmal. Der `.txt`-Upload bestand nach Neustart, und Anzeige sowie gespeicherte Datei entsprachen bytegenau dem UTF-8-Original. Der Test ersetzt für das Speichern den nativen Dateidialog durch einen temporären Zielpfad. Die Prüfungen laufen lokal.

## Stand und Architektur

- Der Desktop-Arbeitsbereich nutzt ein reines Ein-Leisten-Layout ohne zweite Navigationsleiste links, mit Ansichten für **Zuletzt**, **Unterhaltungen**, **Gruppen**, **Kontakte**, **Suche** und **KI**. Unter **Zuletzt** lassen sich Einladungen, ungelesene Benachrichtigungen und Lesezeichen filtern. Favoriten werden über Matrix im Konto gespeichert. Mit `Strg+P` öffnet sich eine schnelle Command Palette.
- **KI-Workspace ohne Fremdserver (`KI`-Tab & Raum-Host):** Freie Anbindung eigener OpenAI-/Hermes-/Ollama-kompatibler Endpunkte über eine gehärtete Main-Prozess-IPC-Bridge (`desktop/llm.cts`, API-Keys im `safeStorage`-Tresor) mit SSE-Streaming, Modell-Abruf (`/models`), einklappbaren `<think>`-Blöcken, Verzweigen, `.md`-Export, lokaler Whisper-Transkription für Sprachnachrichten, `TL;DR`-Raumzusammenfassung, Entwurfs-Verbesserung sowie einem optionalen **Geteilten Raum-KI-Host (`@ki` / `/ki`)**, der Ende-zu-Ende-verschlüsselt direkt in Matrix-Gruppen antwortet.
- **Einstellungen → Darstellung, Bedienung & Sicherheit** bieten Farbschema, Akzent (inkl. freiem Farbwähler), Chat-Stil (Sprechblasen rechts/links, kompakter Discord-Stil oder einzeiliger **IRC-/Entwickler-Stil**), Hintergründe (`Aurora`, `Dots`, `Grid`, `Mesh`, `Warm`), Code-Schriften, Blasen-Rundung, sanfte `@starting-style`-Mikro-Animationen (inkl. *Animationen reduzieren*), Schlüsselwort-Highlights, lokale **PIN-Sperre (`Strg+L` + Auto-Lock)** sowie import-/exportierbare Theme-Pakete.
- Die Anmeldung unterstützt `/.well-known/matrix/client` (mit SSRF-Prüfung gegen private/lokale Netze) sowie Browser-Single-Sign-On (SSO) mit lokalem Loopback-Callback im Desktop-Client. Der Sync nutzt `lazyLoadMembers`.
- Mit der Büroklammer, per Drag & Drop oder über `Strg+V` lassen sich Dateien (standardmäßig 25 MiB, dynamisch bis zum gemeldeten Server-Upload-Limit, 32 MiB Warteschlangenbudget) auswählen, Bilder vor dem verschlüsselten Upload im eingebauten **Bild-Editor** verpixeln/markieren/zuschneiden und Inline-Bilder/-Videos abspielen.
- Verschlüsselte Sprachnachrichten (Aufnahme + Inline-Audioplayer mit `1×/1.5×/2×`-Geschwindigkeit & optionaler Transkription), verschlüsselte 1:1 WebRTC Audio-/Videoanrufe inkl. Bildschirmfreigabe, verschlüsselte MSC3381-Umfragen, **E2EE-Checklisten (`/todo`)**, **gemeinsame E2EE-Raum-Notizen**, Standortfreigaben (`m.location` / `/location`), selbstlöschende Nachrichten (`im.koalachat.expires_at`) sowie eine geplante/Offline-Outbox sind integriert.
- Lesezeichen, Mehrfachauswahl, Datumsfilter in der verschlüsselten Suche, `matrix.to`-Permalinks mit Kontext-Nachladen, Medienbibliothek, Codeblock-Header mit Diff-Highlighting/Collapse, Thread-Verlauf-Nachladen, Raumverzeichnis-Suche/Beitritt, Selbstchat („Notizen“), Markdown-Verlauf-Export sowie Moderations-/Admin-Funktionen (Raumprofil bearbeiten, Rollen, Kick, Ban/Unban, Nutzer ignorieren, Nachrichten melden) stehen bereit.
- Übergroße Textnachrichten können wahlweise **als Textdatei** gesendet oder automatisch/manuell sauber in Teilnachrichten aufgeteilt werden.
- Unverschlüsselte Räume sind standardmäßig im Lesemodus gesperrt und zeigen einen großen Warnhinweis; nach ausdrücklicher Freigabe pro Raum ist Klartext-Textversand möglich (Dateianhänge bleiben gesperrt). Unbekannte Verschlüsselungsalgorithmen bleiben dauerhaft blockiert. Unter **Einstellungen → Sicherheit** lässt sich das Teilen von Schlüsseln an unverifizierte Geräte optional mit dauerhafter Warnung freischalten.
- Der Matrix-Connector kapselt `matrix-js-sdk` samt Rust/WASM-Krypto. Die gemeinsame Oberfläche verwendet den Connector-Vertrag und eine typisierte Plattform-Bridge. Der Electron-Renderer läuft isoliert, sandboxed und mit deaktivierter Node-Integration. [Electron-Sicherheit](https://www.electronjs.org/docs/latest/tutorial/security) · [Matrix JS SDK](https://github.com/matrix-org/matrix-js-sdk)
- Der Prototyp hat einen aktiven Account pro Electron-Profil. Ein Prozess pro Profil besitzt den Crypto-Store. Die Datenbank ist je Homeserver, Konto und Gerät isoliert. Electron `safeStorage` schützt die Sitzung, den Datenbankschlüssel, die Entwürfe und den persistenten Sendestatus.
- Beim Offline-Start zeigt der lokale, mit `safeStorage` geschützte Cache Raumlisten und bis zu 40 Nachrichten je Raum, insgesamt bis zu 4 MiB pro Sitzung. Entwürfe und Dateiübertragungen bleiben getrennt erhalten. Nach der Wiederverbindung übernimmt der Live-Sync.
- **Suche** durchsucht den geladenen Verlauf aller sichtbaren Räume lokal. Ein Treffer öffnet die Nachricht im Verlauf. Beim Offline-Start steht der gespeicherte Ausschnitt zur Verfügung. Ältere Nachrichten werden durch Laden des Verlaufs durchsuchbar.
- **Raumaktionen → Als ungelesen markieren** zeigt den Raum unter **Zuletzt → Ungelesen** an und synchronisiert die Markierung über das Matrix-Konto. Beim Öffnen aus der Raumliste wird sie entfernt. Lesebestätigungen bleiben eine eigene Aktion.
- **Raumaktionen → Leseposition am Verlaufsende speichern** setzt eine private Markierung nach der letzten verfügbaren Nachricht. Sie erscheint im Verlauf, sobald die zugehörige Nachricht geladen ist.
- Ein Direktchat wird über die vollständige Matrix-ID wieder geöffnet. Die Liste zeigt einen Direktchat je Matrix-ID. Falls mehrere Matrix-Räume mit derselben Person existieren, sind deren Nachrichten über **Raumaktionen → Direktchat-Verläufe** erreichbar. [Matrix Direct Messaging](https://spec.matrix.org/latest/client-server-api/#direct-messaging)
- Matrix-Direktchats und private Gruppen werden mit `m.room.encryption` erstellt. Der Sendepfad benötigt einen synchronisierten, beigetretenen Raum mit unterstütztem Verschlüsselungszustand. Liegt das verschlüsselte Sync-Echo des eigenen Geräts vor, kann KoalaChat daraus die Annahme erkennen. Bei einer erneuten HTTP-Sendeoperation bleibt die Transaktions-ID erhalten. Bei Textdateien werden Upload und Nachrichten-Event getrennt gespeichert. Ein verlorener Upload-Response kann dabei ein verwaistes verschlüsseltes Medienobjekt hinterlassen. [Matrix Client-Server API](https://spec.matrix.org/latest/client-server-api/)
- Nach der Raumerstellung können Teilnehmer weitere Matrix-Konten einladen. Einladungen lassen sich ablehnen und Räume verlassen. Öffentliche und private Lesebestätigungen sind ausdrückliche Aktionen.
- Verschlüsselte Antworten behalten ihren Bezug über einen Neustart. Eigene verschlüsselte Textnachrichten lassen sich bearbeiten, ohne den gewöhnlichen Chatentwurf zu verlieren. Über **Entfernen** lässt sich eine eigene verschlüsselte Nachricht nach Bestätigung aus der Unterhaltung entfernen.
- Über **Als Textdatei senden** bleibt die übergroße Nachricht bytegenau erhalten; alternativ teilt **In Teilnachrichten aufteilen** lange Texte sauber an Absatz-/Codeblock-Grenzen auf. Ein optionaler Begleittext wird zusammen mit dem Anhang verschlüsselt gesendet und bleibt bei einer Wiederholung erhalten.
- Bei unterstützten Bildern speichert Matrix Original und bis zu 320 Pixel große Vorschau als getrennte verschlüsselte Dateien. Bei einem Vorschaufehler lässt sich das Original direkt öffnen und speichern. [Matrix-Medienverschlüsselung](https://spec.matrix.org/latest/client-server-api/#sending-encrypted-attachments)
- Der Electron-Desktop-Client (`npm run dist:desktop`) und das Web-Docker-Image (`Dockerfile.web`, `src/web-platform.ts`) sind umgesetzt; Autostart/Minimiert-Start, Medien-Cache-Verwaltung, redigierte Diagnoseberichte und Ed25519-/SHA-512-geprüfte Update-Manifeste (`desktop/updater.cts`) sind enthalten. Mobile/Android ist vorerst bewusst ausgeklammert. [Implementierungsplan](docs/implementation-plan.md) · [Paritätsliste und Abnahmekriterien](docs/parity.md) · [Matrix-API-Funktionsstand](docs/matrix-api.md)
- Veröffentlicht unter der Apache-2.0-Lizenz (`LICENSE`), Sicherheitsmeldeweg unter [SECURITY.md](SECURITY.md), Abhängigkeiten in `package-lock.json`.
