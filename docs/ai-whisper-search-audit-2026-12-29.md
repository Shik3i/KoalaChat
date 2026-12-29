# Audit: Whisper, natürliche Sprachsuche & Embedded Mini-LLM

Datum: 29. Dezember 2026 · Stand: `main` nach `b105fce` (inkl. Übernahme von PR #82 sowie Hangup-/Klingelton-Fixes)

Dieser Bericht dokumentiert den geprüften Ist-Stand in den Bereichen **Whisper-Transkription**, **natürliche Sprachsuche (Chats & Einstellungen)** und **Embedded Mini-LLM (`llama.cpp`)** und gliedert die konkreten Verbesserungen in umsetzbare Phasen.

---

## 1. Whisper-Transkription & Audio-Pipeline

| ID | Schwere | Datei(en) | Befund | Empfehlung |
| --- | --- | --- | --- | --- |
| W-01 | Hoch | `desktop/whisper-extension.cts`, `desktop/native/whisper-sandbox.cs` | Es fehlen Dekodierungs-/Anti-Halluzinations-Parameter (`-l`, `-t`, `-np`, `-ng`, optional `--vad` und `--prompt`, aber kein `-mc`, `--no-speech-thold`, `--entropy-thold`, `--logprob-thold`). Bei Stille, Tastaturklicks oder Rauschen neigt `whisper.cpp` zu Phantom-Texten und Wiederholungsschleifen. | Konservative Anti-Halluzinations-Flags ergänzen: `-mc 64`, `--no-speech-thold 0.6`, `--entropy-thold 2.4`, `--logprob-thold -1.0` (sicher auf macOS & Windows Sandbox). |
| W-02 | Hoch | `src/call-transcription.ts` | `buildPrompt()` überträgt nur `glossary` und Teilnehmernamen (bis 220 Zeichen), aber keinen rollenden Kontext der zuletzt erkannten Äußerung desselben Sprechers. Bei Pausen > 1,8 s gehen Groß-/Kleinschreibung, Satzzeichen und Terminologie-Konsistenz verloren. | Letzten kurzen Kontext-Schnipsel desselben Sprechers (ca. 70–90 Zeichen) hinter dem priorisierten Glossar in `buildPrompt()` mitgeben, ohne das 220-Zeichen-Limit zu sprengen. |
| W-03 | Hoch | `src/call-transcript-text.ts`, `src/call-transcription.ts` | Typische Whisper-Halluzinationen (YouTube-Outros, `[Musik]`, `(applause)`, „Untertitel von …“, exakte Mehrfach-Wiederholungsschleifen) landen ungefiltert in der Live-Mitschrift und im Markdown-Dokument. | Deterministisches Post-Processing (`cleanTranscriptLine`) vor dem Schreiben und vor den Live-Chips einführen: reine Bracket-Tags entfernen, bekannte Phantom-Phrasen bei kurzen Schnipseln verwerfen, 3×+-Satzschleifen kollabieren. |
| W-04 | Mittel | `src/call-transcript-audio.ts` | `Downsampler` verwendet einen reinen Box-Filter (einfaches Mitteln), der Frequenzen > 8 kHz (Sibilanten `s`, `sch`, `f`, `t`) kaum dämpft. Zusätzlich fehlt ein DC-Offset-Filter bei unkonditionierten Audiodaten. | Gewichteten Dreiecks-/Tiefpass-Übergang im `Downsampler` ergänzen (leichte CPU-Last, deutlich weniger Aliasing). |
| W-05 | Mittel | `desktop/whisper-extension.cts` | `transcribe()` ruft pro Sprachabschnitt `this.verified(true)` auf (`forceRuntimeHash = true`), wodurch Runtime-Dateien und `ggml-base-q5_1.bin` bei jedem einzelnen Satz komplett SHA-256-gehasht werden. | Stat-Stamp-Cache (`size:mtimeMs`) auch bei `transcribe()` verwenden (`this.verified(false)`). Symlink-, Größen- und mtime-Prüfungen laufen weiterhin bei jedem Aufruf; Voll-Hash erfolgt bei Installation, Reparatur und geänderten Zeitstempeln/Größen. |
| W-06 | Mittel | `src/call-transcript-words.ts`, `src/call-transcription.ts` | Neu per Inline-Korrektur gelernte Glossar-Begriffe werden ans Ende gehängt; bei vollem 220-Zeichen-Budget fallen sie im `--prompt` hinten weg. | `appendGlossaryTerm` priorisiert Dublettenfreiheit und setzt neu gelernte Fachbegriffe nach vorne bzw. behält aktuelle Begriffe innerhalb des Budgets. |
| W-07 | Niedrig | `src/whisper-tools.ts`, `src/main.ts` | Die Datei-Transkription in den Einstellungen nutzt weder `transcriptGlossary` noch das gewählte `transcriptQuality`-Modell oder `transcriptVad`. | Vorhandene Whisper-Einstellungen optional auch für `whisper-tools.ts` übergeben (ohne UI-Bruch). |

---

## 2. Natürliche Sprachsuche (Chats & Einstellungen)

| ID | Schwere | Datei(en) | Befund | Empfehlung |
| --- | --- | --- | --- | --- |
| S-01 | Hoch | `src/search-index.ts`, `src/main.ts` | `SearchIndex.query()` prüft nur exaktes `lower.indexOf(term)`. Keine Umlaut-/Diakritik-Faltung (`münchen` ≠ `munchen`, `größe` ≠ `grosse`), kein Multi-Token-AND, keine Tippfehler-Toleranz und keine Unterstützung für natürliche Ausdrücke („gestern von Anna pdf“). In `src/main.ts:3953` wird die semantische Suche komplett abgeschaltet, sobald ein Filter aktiv ist. | Diakritik-Faltung, Multi-Token-Scoring (exakt > Phrase > alle Tokens > Fuzzy) und gefilterte semantische Suche ermöglichen (Filter auch auf semantische Treffer anwenden!). |
| S-02 | Hoch | `src/semantic-index.ts`, `src/main.ts` | `hybridRrf()` ist in `src/semantic-index.ts:59` bereits implementiert, wird in `src/main.ts` aber gar nicht aufgerufen. Semantische Treffer werden nur lose hinter den Keyword-Treffern angehängt. | Echte Reciprocal Rank Fusion (`hybridRrf`) in der Chat-Suche nutzen, wenn sowohl Keyword- als auch semantische Treffer vorliegen. |
| S-03 | Hoch | `src/settings-search.ts`, `src/settings-extras.ts` | `registerSettingsSemanticScorer()` ist im gesamten Repo nirgendwo registriert (toter Hook). Zudem verwässern natürliche Stoppwörter (`wie`, `mache`, `ich`, `wo`, `kann`, `den`) die Token-Bonuswertung, und `.setting-hint`-Beschreibungstexte werden gar nicht durchsucht. | Stoppwort-Bereinigung (DE/EN) einführen, `.setting-hint`-Texte in `SettingsSearchEntry.description` mitindexieren, natürliche Phrasen/Synonyme erweitern und `registerSettingsSemanticScorer` mit einem lokalen Scorer (Embedding oder Mini-LLM) verdrahten. |
| S-04 | Mittel | neues Modul `src/nl-search-parser.ts`, `src/main.ts` | Natürliche Suchanfragen wie „letzte Woche von Anna PDF“, „gestern Bilder in Team“ oder „last week from Max attachment“ werden buchstäblich als Text gesucht und liefern 0 Treffer. | Deterministischer 0-ms-Query-Parser (DE/EN) für Zeitfenster (`heute`, `gestern`, `vorgestern`, `letzte woche`, `diese woche`, `letzten monat`, `diesen monat`, `today`, `yesterday`, `last week`, `this week`, `last month`), Medientypen (`bilder`, `fotos`, `videos`, `pdf`, `datei`, `anhang`, `media`, `files`, `photos`), Absender (`von X`, `from X`) und Räume (`in X`). |
| S-05 | Mittel | `src/settings-search.ts` | Es fehlen Synonyme für neuere Features: Auflegen/Anruf-Ende, Overlay/In-Game, Mitschrift/Zusammenfassung/Protokoll, Aufnahme/Recording, Glossar/Wörterbuch, Zoom/Skalierung, Cache/Speicher, Changelog/Neu. | Synonymgruppen gezielt ergänzen und Testfälle in `test/` abdecken. |

---

## 3. Embedded Mini-LLM (`llama.cpp`) & Lokale KI-Integration

| ID | Schwere | Datei(en) | Befund | Empfehlung |
| --- | --- | --- | --- | --- |
| A-01 | Hoch | `desktop/mini-llm-extension.cts`, `desktop/llm.cts`, `desktop/main.cts` | `gbnfGrammars` (`yesNo`, `smartReplies`) sind definiert, werden aber **nirgends** an `llama-server` übergeben. Bei kleinen lokalen Modellen (z. B. 1.7B) reduziert GBNF-Constrained-Decoding Parse-Fehler und Retries praktisch auf null. | Sicheres Allowlist-Feld `grammar?: "yesNo" | "smartReplies" | "wordSuggestions"` in `llm:quick` / `completeLlmQuick()` ergänzen und ausschließlich für `__embedded_mini_llm__` in die JSON-Payload (`grammar`) auflösen. Keine rohen Grammatik-Strings aus dem Renderer akzeptieren! |
| A-02 | Hoch | `desktop/llm.cts`, `src/call-live-chips.ts`, `src/llm-ui.ts` | `completeLlmQuick()` sendet kein `cache_prompt: true`. Bei wiederholten System-Prompts (Live-Chips, Wortkorrektur, Smart Replies) wird der Prefix jedes Mal unnötig neu berechnet. | `cache_prompt: true` standardmäßig in `completeLlmQuick()` setzen (wirkt zusammen mit `--cache-reuse 256` im `llama-server`). |
| A-03 | Hoch | `desktop/mini-llm-extension.cts` | `buildMiniLlmServerArgs()` nutzt keinen `--parallel 1` / `-np 1`-Switch, wodurch `llama-server` unnötig mehrere Slots (KV-Cache-RAM) reserviert. Auf Windows läuft `llama-server.exe` zudem ohne `BelowNormal`-Priorität. | `--parallel 1` bei kleinen Embedded-Modellen setzen (halbiert/viertelt KV-Cache-Bedarf) und auf Windows mit niedrigerer CPU-Priorität starten (`os.setPriority`). |
| A-04 | Mittel | `src/llm-ui.ts`, `src/settings-search.ts`, `src/main.ts` | Das eingebettete Modell wird nicht als automatischer lokaler Fallback für optionale Hintergrund-Aufgaben (z. B. Live-Wortkorrektur, Einstellungssuche-Reranking) angeboten, wenn es installiert und aktiv ist. | `fastProfile()` respektiert explizite Nutzerwahl; optionales `registerSettingsSemanticScorer` auf lokales Embedding-Profil (mit sauberem Fallback auf `rankSettingsEntries`) verbinden. |
| A-05 | Mittel | `desktop/mini-llm-extension.cts`, `src/llm-ui.ts` | `manifest.embeddingModel` wird in `verified()` und `status().size` berücksichtigt, aber nicht über `start()`/`llm:embed` bedient. | Phase 3 (benötigt separates Embedding-Flag/Sidecar im signierten Erweiterungskatalog): eigenes Embedding-Startprofil oder Katalog-Update planen, ohne das Haupt-Chat-Modell mit `--embedding` zu brechen. |
| A-06 | Niedrig | `src/mini-llm-tools.ts` | Keine sichtbare Anzeige der letzten lokalen Antwortzeit / Modell-Cache-Zustände in den Einstellungen. | In Phase 3 als kompakte Statuszeile ergänzen. |

---

## 4. Phasenplan

### Phase 1 — Sofort-Verbesserungen (hoher Hebel, geringes Risiko) — *wird jetzt umgesetzt*
1. **Whisper (W-01, W-02, W-03, W-04, W-05, W-06):**
   - Anti-Halluzinations-Flags (`-mc 64`, `--no-speech-thold 0.6`, `--entropy-thold 2.4`, `--logprob-thold -1.0`) in `whisper-extension.cts` und `whisper-sandbox.cs`.
   - Stat-Stamp-Caching (`verified(false)`) bei `transcribe()` statt Voll-Hash pro Satz.
   - Rolling Per-Speaker Context in `TranscriptSession.buildPrompt()` + Glossar-Priorisierung.
   - Halluzinations- & Wiederholungs-Bereinigung in `src/call-transcript-text.ts` + Integration in `src/call-transcription.ts`.
   - Dreiecks-/Tiefpass-Gewichtung im `Downsampler` (`src/call-transcript-audio.ts`).
2. **Natürliche Sprachsuche (S-01, S-02, S-03, S-04, S-05):**
   - Neues Modul `src/nl-search-parser.ts` (DE/EN Zeit-, Medien-, Absender- und Raum-Erkennung + Stoppwort-Entfernung).
   - `SearchIndex.query()` mit Diakritik-Faltung, Multi-Token-Scoring und Tippfehler-Toleranz (`src/search-index.ts`).
   - Echte hybride Suche (`hybridRrf`) + Filter-Weitergabe an semantische Treffer in `src/main.ts`.
   - `settings-search.ts`: Stoppwort-Filter, Synonym-Erweiterung, `.setting-hint`-Indexierung & lokale Embedding-Hook-Verdrahtung in `src/settings-extras.ts` / `src/main.ts`.
3. **Embedded Mini-LLM (A-01, A-02, A-03):**
   - Allowlist-basierte GBNF-Grammatiken (`yesNo`, `smartReplies`, `wordSuggestions`) in `desktop/mini-llm-extension.cts`, `desktop/llm.cts`, `desktop/main.cts`, `src/platform.ts`, `src/llm-ui.ts` und `src/main.ts`.
   - `cache_prompt: true` in `completeLlmQuick()` und `--parallel 1` in `buildMiniLlmServerArgs()`.
   - `BelowNormal`-Prozesspriorität für `llama-server.exe` unter Windows.

### Phase 2 — Nachgelagerte Komfort- & Qualitätsverbesserungen
- `whisper-tools.ts` an `transcriptGlossary`, `transcriptQuality` und `transcriptVad` anbinden (W-07).
- Sichtbare abwählbare NL-Filter-Chips direkt in der Suchleiste beim Tippen natürlicher Anfragen (z. B. *„gestern · PDF · von Anna“*).
- Optionales lokales Reranking für die Einstellungssuche über `__embedded_mini_llm__` (als Ergänzung zum Embedding-Scorer, nur auf explizite Aktion oder nach Debounce).
- Unit- & Regressionstests für alle neuen Module und Pfade ergänzen.

### Phase 3 — Größere Architektur-/Katalog-Änderungen (separat planen)
- Separates Embedding-Sidecar bzw. Katalog-Update für `manifest.embeddingModel` (A-05), damit semantische Suche auch komplett ohne externes Ollama läuft.
- Windows Job-Object (`KILL_ON_JOB_CLOSE`) für `llama-server.exe` (analog zu `whisper-sandbox.cs`), damit bei hartem Prozessabbruch kein verwaister Server-Prozess zurückbleibt.
- Latenz-/Token-Telemetrie und Warmup-Steuerung in `src/mini-llm-tools.ts` (A-06).
- Benchmark-Messreihe mit deutschen & englischen Call-Fixtures gegen reale `base`/`small`/`turbo`-Modelle (Wortfehlerrate + Halluzinationsrate vor/nach Phase 1).

---

## Offene Abnahme

- Windows x64: `whisper-sandbox.exe` muss mit den neuen Flags gegen ein echtes `whisper-cli.exe`-Paket geprüft werden (`npm run build` baut die Sandbox-Binary neu).
- macOS arm64: `whisper-cli` mit `-mc 64 --no-speech-thold 0.6 --entropy-thold 2.4 --logprob-thold -1.0` und `llama-server --parallel 1` im echten Betrieb testen.
- Semantische Suche & Settings-Scorer mit aktivem lokalem Ollama-/Embedding-Modell sowie mit `__embedded_mini_llm__` (GBNF) gegenprüfen.
