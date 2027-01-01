# Schnell-Audit: Kleinigkeiten und QoL (1. Januar 2027)

Stand: nach 0.18.1. Schneller Durchgang per Code-Suche, nicht gemessen und nicht in der laufenden App geprüft. Jeder Punkt ist ein Vorschlag.

## Behoben in 0.18.1

| Befund | Lösung |
|---|---|
| Ordner-Dropdown ragt rechts über die Seitenleiste (`.sidebar-tools`: 16 px Einzug plus `width: 100%`) | `width: auto` und `max-width: calc(100% - 32px)` |
| KI-Fehler nur „fetch failed“, wenn Ollama nicht läuft | `llmFetch` meldet Adresse und Ursache (`ai.endpointUnreachable`) |
| Test `call-transcription-audio` mit festem Jahr 2026 schlug am 1.1.2027 fehl | Jahr aus `new Date()` |

## Fehler und Risiken

1. **Weitere rohe `fetch`-Aufrufe ohne lesbare Fehlermeldung.** `desktop/llm.cts` (Embeddings, Zeile ~597) und `desktop/llm-discover.cts` (`probeJson`) geben bei Verbindungsfehlern weiter „fetch failed“ aus. Embeddings sollten denselben Umweg über `llmFetch` nehmen.
2. **Zeitabhängige Tests.** Viele Tests nutzen feste Daten (`new Date(2026, 11, …)`, `call-2026-12-26.md`). Die meisten sind mit festem `now` unkritisch. Prüfen und bei Bedarf Uhr einfrieren: `test/audit-phase1.spec.ts`, `test/call-live-chips.spec.ts`, `test/audit-0.13.4.spec.ts`. Der 1.1. hat gezeigt, dass das knapp wird.
3. **Leere `catch {}`-Blöcke** (`desktop/main.cts` 5, `desktop/app-update-host.cts` 4, `desktop/whisper-server.cts` 2, `src/calls.ts` 2). Mindestens mit Debug-Log versehen, damit Ursachen nicht verschwinden.
4. **`package-lock.json` steht auf 0.17.6** und ist damit nicht mit `package.json` synchron. `npm install --package-lock-only` erledigt das.
5. **Release-Skript beendet mit Exit-Code 1**, obwohl alles veröffentlicht war (Ursache: `Select -Last` im Aufruf und Stderr-Ausgabe von `git`/`gh`). Skript sollte am Ende eindeutig 0 zurückgeben.
6. **Pre-Push-Hook braucht etwa 3,5 Minuten.** Wenn er wie ein Hänger aussieht, hilft eine Fortschrittsmeldung („verify läuft, ca. 3–4 min“).

## QoL-Vorschläge

1. **KI-Panel:** Bei nicht erreichbarem Ollama einen Button „Server prüfen“ oder „Ollama starten“ zeigen, statt nur Text. Modelllisten im Dropdown nicht abschneiden („Ollama · gem…“), sondern per Tooltip oder breiterem Feld ausschreiben.
2. **Vorab-Status** für den lokalen KI-Server im Panel (grün oder rot), damit man nicht erst auf „Geschwindigkeit testen“ klicken muss.
3. **Seitenleiste:** Datum und Vorschau bei schmaler Breite nicht abschneiden (Container-Queries existieren bereits, Schwellenwerte bei 265/240/215 px prüfen). Ordner-Filter als Chip oder ausklappbar, wenn nur ein Ordner existiert.
4. **Windows-Dateiname-Tests** auf `mkdtemp` umstellen, um Race-Fehler (EEXIST) zu vermeiden.
5. **Changelog-Dialog:** Änderungen zum Release direkt aus `docs/release-notes/*.md` erzeugen, damit nur eine Quelle gepflegt wird.
6. **Versionsprüfung in `verify`:** Fehlschlag, wenn `package.json`, Lockfile und Changelog-Eintrag nicht dieselbe Version haben.

## Nächste Schritte

Reihenfolge nach Nutzen und Aufwand: 1, 4, 5 (klein), dann 2 und 3, danach die QoL-Punkte 1 bis 3.
