# Mitschrift im lokalen Release-Kandidaten vom 20. Dezember 2026

Arbeitsstand auf `main` bei `07b8fb0` mit lokalen Änderungen aus dem [Release-Audit](release-audit-2026-12-20.md).

## Änderungen

- **Mikrofon und Bildschirmton.** MatrixRTC verwendet für die Mitschrift die LiveKit-Mikrofonpublikation je Gegenstelle. Die Call-Wiedergabe enthält weiterhin den gewünschten Bildschirmton. Spät beitretende Geräte werden erst nach einem erneuten verschlüsselten Raumhinweis in die Aufnahme aufgenommen. Nach einem Verbindungsverlust pausiert die Erfassung bis zum erneuten Hinweis. Beim Sperren werden die Taps geschlossen und ein Stopphinweis versucht. [Quellen](../src/rtc-calls.ts) · [Aufnahmezustand](../src/call-transcript-ui.ts)
- **Dokument und Wiederherstellung.** Eine Aufnahme reserviert ihren Ordner vor der ersten Dokumentanlage. Der Desktop sperrt den Ordnerwechsel, solange Aufnahme oder Wiederherstellungsdaten ihn benötigen. Temporäre Lesefehler halten den verschlüsselten Spool zur Wiederholung zurück. Der Prüffall bestätigt, dass bereits gespeicherte Zeilen in derselben Datei bleiben. [Speicherpfad](../desktop/main.cts) · [Regressionstest](../test/call-transcription-session.spec.ts)
- **Datenschutz.** Der Speicherort und mögliche Synchronisierung werden vor Aufnahme bestätigt. Automatische Zusammenfassungen verwenden ausschließlich ein lokal konfiguriertes Modell. Online-Zusammenfassungen erfordern eine Aktion und eine Bestätigung mit Zieladresse. Der Hauptprozess prüft den gewählten Endpunkt und das Modell vor dem Versand. Die Einstellungen zeigen verschlüsselte Wiederherstellungsabschnitte zum Wiederholen oder Löschen. Der Spool begrenzt die Aufnahme auf 512 MiB pro Profil. [Einstellungen](../src/call-transcript-settings.ts) · [Zusammenfassung](../src/call-transcript-ui.ts)
- **Live-Mitschrift.** Die Call-Ansicht zeigt bestätigte Zeilen und Marker mit Sprecher und Zeitmarke, unabhängig von Live-Vorschlägen. Sie folgt neuen Zeilen, solange am Ende gelesen wird. Nach dem Auflegen führt die Ergebnisleiste zum Dokument und zeigt Nachlauf oder Lücken. Sperren und Wechsel in ein anderes Konto räumen den angezeigten Text. [Dokumentansicht](../src/call-transcript-live.ts)
- **MatrixRTC-Diagnostik.** Je eine Server-Ping-Zeile für Upload und Download. Mikrofon, Bildschirmton, Kamera und Bildschirmvideo haben eigene Zustände. Ein fehlender Zähler bleibt unbekannt. Die Diagramme zeigen bei einem gemessenen Maximum von null auch null an. Das lokale Labor registriert `lk-jwt-service:0.11.0` als Anwendungsdienst. Die dafür generierten Tokens liegen im Docker-Volume. [Laborkonfiguration](../compose.yaml) · [Upstream-Migrationsanleitung](https://github.com/element-hq/lk-jwt-service/blob/v0.11.0/docs/deployment.md)

## Whisper mit echten Sprachaufnahmen

Sechs Aufnahmen aus dem FLEURS-Validation-Split, je drei aus `de_de` und `en_us` (Zeilen 0–2). Umgewandelt in 16 kHz Mono PCM. Native Whisper-Erweiterung `1.1.0` mit `ggml-base-q5_1.bin` unter Windows im AppContainer. Wortfehler als Wort-Editierabstand auf kleingeschriebenem Text ohne Satzzeichen. Die Zeit bis zur ersten Ausgabe stammt aus einer Wiedergabe der Originalframes durch den Produkt-Segmentierer plus gemessener serieller Whisper-Zeit. LiveKit, AudioWorklet-Transport, verschlüsselter Spool und tatsächlicher UI-Render sind in dieser Zeitmessung nicht enthalten. [FLEURS, CC BY 4.0](https://huggingface.co/datasets/google/fleurs)

| Pfad | Wortfehler / Referenzwörter | Vollständig ausgelassene Aufnahmen |
| --- | ---: | ---: |
| Vollständige WAV, feste passende Sprache | 18 / 128 | 0 / 6 |
| Vollständige WAV, `auto` | 18 / 128 | 0 / 6 |
| Alter Call-Segmentierer (`0.012`, `600 ms`) | 70 / 128 | 2 / 6 |
| Neuer Call-Segmentierer (`0.0015`, `400 ms`) | 51 / 128 | 0 / 6 |

Der Kandidat gab die erste Zeile nach **3,01–13,04 s** ab Beginn der jeweiligen Aufnahme aus. Einzelne Whisper-Jobs dauerten **0,71–1,29 s**. Bei −20 dB Pegel lieferten vier von sechs Aufnahmen mindestens einen Abschnitt, zuvor keine. Zwei normalpegelige englische Aufnahmen haben weiterhin größere Auslassungen. Das kleine Fixture-Set belegt die Verbesserung bei leiser Sprache. Es liefert keine Freigabe für echte Mehrpersonen-Calls, gemischte Sprachen, Hintergrundgeräusche oder ein Latenzbudget. Schwellen- und Referenzmessungen liegen lokal in `.local/transcription-check/2026-12-20-fixtures`.

## Abnahme

- Verbundener MatrixRTC-Test auf Windows mit Synapse `1.167.0`, LiveKit `1.14.0` und `lk-jwt-service:0.11.0`. E2EE-Direkt- und Gruppenanruf, Mikrofon und Bildschirmton unabhängig, dekodierter synthetischer 1200-Hz-Ton mit Freigabe, ohne Freigabeton nur Mikrofon, beide numerischen Server-Pings und gestopptes Polling bei geschlossenem Panel.
- Drei unsichtbare Electron-Mitschrifttests prüften AudioWorklet, Zeitbasis bei Pause/Stopp, Hinweise bei Start, Abbruch, Sperre und spätem Beitritt, Ausschluss der Bildschirmtonquelle und Live-Text bei ausgeschalteten Chips. Diese Tests verwenden synthetische Tracks und simulierte Whisper-Antworten.
- Über die Desktop-Bridge im temporären Profil geprüft. Ein veraltetes Speicherziel und ein Ordnerreset während einer bestehenden Reservierung wurden abgelehnt. Nach Entfernen der Reservierung war der Reset möglich.
- Native Windows- und macOS-Systemtonfreigabe sowie Element-Interop bleiben offen. Der MatrixRTC-Test ersetzt die Betriebssystem-Bildschirmaufnahme durch synthetische Medien und misst den realen Empfangspfad ab der LiveKit-Publikation.
- Der Volltest in `npm run verify` ergab 207 bestanden, 2 übersprungen und 2 fehlgeschlagen. Der Lifecycle-Test scheiterte mit `track.applyConstraints is not a function` am veralteten Test-Track. Im Desktop-Call überdeckte der Chat-Editor bei geöffneten Stats den Mikrofonknopf. Der Test-Track implementiert jetzt die verwendeten WebRTC-Methoden. Im angedockten Call teilen sich Medien, Stats und Mitschrift den verfügbaren Platz oberhalb des Editors.
- Nach den Korrekturen bestanden 14 gezielte Lifecycle-, Voice-/Call- und MatrixRTC-Tests. Der Mikrofonknopf war nach dem Wechsel aus der vergrößerten Call-Ansicht wieder klickbar. Weitere 45 gezielte Prüfungen deckten Dokument, Wiederherstellung, VAD, Zusammenfassungsfreigabe und Audit-Lifecycle ab.
- `npm run typecheck`, `npm run build` und `git diff --check` sind auf dem finalen Arbeitsstand grün. Das im Volltest übersprungene Abschluss-Gate `node scripts/benchmark-timeline.mjs --check` wurde separat ausgeführt und bestand. Median des Offline-Starts: 1193 ms.
