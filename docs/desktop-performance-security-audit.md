# KoalaChat Desktop – Performance- und Sicherheitsaudit

Stand 2026-12-03. Geprüft wurde der aktuelle Windows-x64-Arbeitsbaum einschließlich der lokalen Erweiterungsänderungen. Der Audit verändert keinen Produktcode. Prioritäten beziehen sich auf Freigabe und Bearbeitungsreihenfolge. Statische Befunde sind als solche gekennzeichnet.

## Sicherheitsbefunde

| Priorität | Befund | Evidenz und Abnahme |
|---|---|---|
| Hoch | **Desktop-Release-Signatur erfasst das App-Paket nicht vollständig.** | Statisch. `scripts/package-desktop.mjs:31–42,68–82` kopiert JS, Worker, C#-Launcher, Katalog und öffentlichen Schlüssel in `resources/app`, bindet aber nur den Hash der EXE an das Manifest. Der allgemeine Desktop-Updater-Verifizierer ist nur in Tests referenziert. Vor Veröffentlichung das tatsächlich ausgelieferte Archiv signieren und dessen Inhalt prüfen. Abnahme mit einer Änderung an einer App-Ressource und an der EXE, beide müssen zur Ablehnung führen. Den Erweiterungs-Katalog separat behandeln. |
| Hoch | **Der OCR-WASM-Kern meldet eine ältere Tesseract-Codebasis.** | `TessBaseAPI.Version()` meldet lokal `5.1.0-288-g2a9c1`, obwohl das npm-Paket `tesseract.js-core@7.0.0` heißt. Der exakte Fork-Commit `2a9c1c49c360462733c386d2a44fcd22c4e21411` datiert vom Dezember 2025, der dokumentierte Upstream-Fix für den Speicherfehler bei Mehrsprachenerkennung vom Oktober 2026. KoalaChat lädt Deutsch und Englisch gemeinsam. Die Versionsmeldung liegt im gemeldeten Bereich der nativen Engine. Ein äquivalenter früherer Fork-Fix ist nicht nachgewiesen. Vor Freigabe den Patchstand des konkreten Fork-Commits belegen oder auf einen entsprechend gepatchten WASM-Build aktualisieren. [Fork-Commit](https://github.com/Balearica/tesseract/commit/2a9c1c49c360462733c386d2a44fcd22c4e21411) · [Upstream-Advisory](https://github.com/tesseract-ocr/tesseract/security/advisories/GHSA-jrf4-mx9r-v94h) · [Tesseract 5.5.5](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.5) |
| Hoch | **Medien-IPC verliert die Kontoidentität bei mehreren Konten auf demselben Homeserver.** | Statisch. `desktop/main.cts:731–760` entscheidet anhand des Origins, bevorzugt dabei das Hauptkonto und akzeptiert auf dem Ursprung auch Pfade außerhalb der vorgesehenen Medienroute. `src/matrix.ts:1211–1234` gibt nur die URL weiter. Konto-ID oder opake Sitzungsreferenz und die erwartete Medienroute an den IPC-Vertrag binden. Abnahme mit zwei Konten auf demselben Origin, Medien nur für Konto B, gemeinsam sichtbare Medien, Kontoentfernung und Redirect ohne Weitergabe des Bearer-Tokens. |
| Hoch | **Automatische Matrix-Discovery prüft den Start- und Zielserver, aber nicht die einzelnen HTTP-Weiterleitungen.** | Statisch. `desktop/profile.cts:38–47,81–99` nutzt für Well-known `redirect: "follow"`; die Größenprüfung erfolgt erst nach `text()`. Weiterleitungen einzeln validieren, Verbindungsziel an die DNS-Prüfung binden und den Antwortkörper beim Lesen begrenzen. Abnahme für einen zulässigen Hostwechsel, mehrere Hops, interne Ziele und übergroße Antworten. In diesem Audit wurden keine internen Ziele angesprochen. |
| Hoch | **„Medien-Cache leeren“ kann durch einen bereits laufenden Download rückgängig gemacht werden.** | Statisch. `src/media-cache.ts:23–28,57–83` leert `pending`, blockiert aber spätere Einträge von vorher gestarteten Promises nicht. Ein alter Job kann zudem das neuere `pending`-Element desselben Schlüssels löschen. Generation und Abbruchsignal je Cache verwenden, Ergebnisse nach Clear verwerfen. Abnahme: verzögerter Download, Clear mit und ohne Wiederanfrage desselben Schlüssels, Profilwechsel und Fehlerantwort. |
| Mittel | **OCR-Arbeiter ist bei einem Fehler während der Initialisierung nicht direkt terminierbar.** | Statisch. `src/ocr-tools.ts:13–49` hat den Worker-Handle erst nach dem Auflösen von `createWorker`. Nach Timeout lässt die äußere Promise wieder neue Jobs zu. Die installierte Tesseract-Implementierung lehnt während des Ladens einzelne Jobs ab, löst aber die äußere Worker-Promise nur im Erfolgsfall auf. Initialisierung, Timeout, Abbruch und Jobende über einen gemeinsam besessenen Worker-Handle bündeln. Abnahme: Modell fehlt während Initialisierung, Worker antwortet nicht, wiederholter Abbruch, Profilwechsel. Worker-Anzahl und Arbeitssatz mit erfassen. |
| Mittel | **Tresor schützt persistierte Inhalte, Speicherrückstände müssen separat geprüft werden.** | Statisch. `desktop/profile-vault.cts:40–72,129–145` migriert synchron durch Zwischen- und Altverzeichnis. Nach regulärem Erfolg werden Altelemente gelöscht. Prozessabbruch, volle Platte, Windows-Dateisperren, Crashdumps, Zwischenablage und Auslagerung sind mit dieser Codelektüre nicht abgenommen. `src/matrix.ts:220–223,374–375` leert Recovery-Bytes in einem anderen Pfad als `stop()`; den Stop-/Lock-Vertrag explizit prüfen. |
| Mittel | **Produktiver Erweiterungsvertrauensanker ist eine Freigabevoraussetzung.** | Der vorangegangene Test mit Testschlüsseln deckte gültige Signaturen, Downgrade und Installation ab. Schlüssel-Provisionierung, Rollout, Rotation, Widerruf, Aufbewahrung der höchsten freigegebenen Revision nach Wiederherstellung eines Profils und Produktions-URL separat abnehmen. Referenzen: `desktop/extension-catalog.cts`, `extensions/README.md`. |

Vorhandene Schutzmaßnahmen: Electron-Renderer mit Sandbox und Context Isolation, Navigation und neue Fenster gesperrt, typisierte Preload-Brücke und Senderprüfung. Matrix-Mediendownloads haben ein Byte-Limit, Timeout und lassen den Bearer bei Cross-Origin-Hops weg. Erweiterungspakete prüfen SHA-256 und Größe sowie Quellpfade. Der lokale Whisper-Prozess läuft im Windows-AppContainer. Diese Kontrollen ersetzen keine Negativtests der oben genannten Grenzfälle.

## Leistung und Speicher

| Workload | Median | p95 | Zusätzliche Messung |
|---|---:|---:|---|
| Timeline, 100 synthetische Nachrichten | 54,4 ms | 64,7 ms | 100 gemountete Zeilen |
| Timeline, 1.000 synthetische Nachrichten | 36,4 ms | 44,0 ms | 6 gemountete Zeilen |
| Timeline, 5.000 synthetische Nachrichten | 31,2 ms | 54,4 ms | 7 gemountete Zeilen |
| Timeline, 5.000 verschlüsselte Events gegen Docker-Synapse | 39,0 ms | 51,1 ms | 8 Proben, längste Probe 51,1 ms |
| Suche in der synthetischen Fixture | 24,8 ms | 29,4 ms | 8 Proben |
| 5 MiB Attachment in den Vault schreiben | 32,9 ms | 38,5 ms | 8 Proben |
| 5 MiB Attachment aus dem Vault lesen | 27,0 ms | 30,0 ms | 8 Proben |
| Verlaufscache lesen | 0,6 ms | 1,2 ms | 58.261 Bytes Cache auf Platte |
| Neustart bis zur Offline-Verlaufsanzeige | 972 ms | — | Einzelmessung |

Gemessen mit `scripts/benchmark-timeline.mjs --check --profile` und `scripts/benchmark-encrypted-timeline.mjs` auf einem Ryzen 7 7800X3D mit Electron 45.5.0. Der bestehende Grenzwert für 5.000 synthetische Nachrichten ist Median <250 ms und <150 gemountete Zeilen. Der Benchmark misst Auswahl bis Paint, keine einzelnen Framezeiten. Die unterschiedlich große Fixture nutzt erst über 120 Einträgen Virtualisierung. Der kleinere Raum kann dadurch teurer sein. Es gibt keinen äquivalent gemessenen älteren Build, daher keinen belegten Vorher/Nachher-Verlust.

### 96 Raumwechsel mit Scrollen

Synthetische Fixture mit drei Räumen, vier Blöcke zu 24 Wechseln. Nach jedem Block erzwungene Chromium-GC per CDP.

| Wechsel | JS-Heap MiB | DOM-Knoten | DOM-Dokumente | JS-Listener | Renderer-Arbeitssatz MiB |
|---:|---:|---:|---:|---:|---:|
| 0 | 19,62 | 4.476 | 3 | 359 | 218,54 |
| 24 | 21,41 | 4.475 | 3 | 360 | 228,46 |
| 48 | 19,77 | 4.475 | 3 | 366 | 232,86 |
| 72 | 19,80 | 4.475 | 3 | 354 | 237,38 |
| 96 | 19,95 | 4.475 | 3 | 366 | 239,65 |

Kein fortlaufendes Wachstum des JS-Heaps oder der DOM-Knoten in diesem Szenario. Der Renderer-Arbeitssatz stieg um 21,1 MiB und hatte nach 96 Wechseln noch kein beobachtetes Plateau. Arbeitssatz allein belegt kein Leak. Der Versuch erfasst weder native Decoder-/WASM-Allokationen noch lange WebRTC-Sitzungen. Start- und Schlussmessung landeten im selben Raum, da jeder Block alle drei Räume zyklisch durchläuft.

Ein frischer zweiter Prozess wiederholte den Versuch mit 480 Wechseln in zehn Blöcken zu 48. Der Renderer-Arbeitssatz stieg von **200,34 auf 251,78 MiB** (+51,44 MiB). Der JS-Heap nach GC stieg von **19,61 auf 20,23 MiB**, die DOM-Knoten gingen von 4.476 auf 4.475. Der Arbeitssatz stieg an allen zehn Messpunkten. Logs: `.local/audit-heap.log` und `.local/audit-heap-long.log`.

Ein zusätzlicher serieller A/B-Lauf mit jeweils frischem Prozess und identischer Frame-Wartefolge verglich 96 Wechsel mit Leerlauf. Bei Raumwechseln stieg der Renderer-Arbeitssatz um **22,49 MiB**, die privaten Renderer-Bytes stiegen um **22,59 MiB**. Nach Leerlauf waren es **2,74 MiB** beziehungsweise **2,73 MiB**. JS-Heap nach GC wuchs in beiden Läufen um rund **0,22 MiB**. Das belegt belastungsabhängige Speicherzunahme außerhalb des gemessenen JS-Heaps. Die Ursache bleibt offen, da der Versuch native Allocator-, WASM-, Renderer- und Grafik-Caches nicht einzeln aufschlüsselt. Nächste Messung: Chromium-Memory-Trace mit langen Abkühlphasen und getrennten Scroll-, Layout- und Raumwechsel-Workloads. Logs: `.local/audit-heap-idle.log` und `.local/audit-heap-active.log`.

### Performance-Hotspots aus dem Code

1. **Medien und Vault.** `desktop/main.cts:674–696,761–781` hält Download-Chunks und zusammengefügte Bytes gleichzeitig, danach folgen IPC und Entschlüsselung. Der Attachment-Vault kodiert Base64 und führt Verschlüsselung, Größenprüfung und Schreiben synchron im Main-Prozess aus. Ein Limit von 25 MiB pro Eingabe begrenzt weder Spitzenkopien noch parallele Downloads. Abnahme mit drei gleichzeitigen 25-MiB-Transfers, Abbruch, voller Platte, Main-Thread-Delay und Zeit bis zum Leerlauf. Langfristig Binärformat und begrenzte parallele Arbeit.
2. **Virtuelle Timeline.** `src/virtual-timeline.ts:48–63,104–111` baut Offset- und Indexstrukturen über den gesamten Verlauf neu beziehungsweise aktualisiert die Offsets nach Höhenänderungen. Unter 121 Einträgen wird komplett gemountet. Testen: wechselnde Zeilenhöhen durch Attachment-Previews, Pagination während Scrollen, Zoom, Live-Nachrichtenserie und Scrollanker. Erst bei einem gemessenen P95-Frameproblem auf inkrementelle Offsets umrüsten.
3. **Suchindex.** `src/search-index.ts:140–174,181–205` normalisiert Treffer beim Suchen erneut, sortiert alle Treffer vor dem Limit und serialisiert den Index für Budget und Persistenz. Er ist auf 4.000 Dokumente und etwa 3 MiB begrenzt. Testen: häufiger Suchbegriff, mehrere aktive Konten, fortlaufende Sync-Events und mehrsprachige Texte. Vorberechnete Normalisierung und früh begrenzte Treffer wären die ersten Optimierungen.
4. **Spracherkennung und OCR.** Whisper liest die Prüfsummen der installierten Dateien vor einem Job erneut und startet einen isolierten Prozess. OCR startet den Worker pro Job. Das hält Leerlauf schlank, erhöht aber die Kaltstartkosten. Whisper prüft die tatsächliche Audiodauer in `src/whisper-tools.ts:5–10` erst nach der Ganzdatei-Dekodierung. Abnahme mit stark komprimiertem Audio, Fehler in der Worker-Initialisierung, Abbruch und 50 wiederholten Jobs. Speicher, Responsivität und ersten Ausgabezeitpunkt messen, bevor ein langlebiger Worker eingeführt wird.
5. **Gruppenanrufe.** `src/group-calls.ts:124–149,281–283` nutzt ein Peer-Mesh mit maximal sieben Gegenstellen pro Client. Der vorangegangene Live-Test deckt drei Teilnehmer ab. Für das Limit von acht Teilnehmern fehlen CPU, Upload-Bitrate, Frames, Paketverlust und Qualität auf realen Geräten. Peer-, Kamera-, Bildschirm- und Timer-Cleanup sind im Code vorhanden und brauchen einen Wiederholungs-Soak.

## Assets und Build-Größe

| Datei | Ist | Messung und Bewertung |
|---|---:|---|
| `public/brand/icon.png` | 77.659 B, 256 × 256 | Probe als 256-Farben-PNG: 13.256 B, 82,9 % kleiner. Roher mittlerer Fehler pro RGBA-Kanal 1,59 / 1,19 / 1,32 / 0,30 von 255. Separater 64-px-PNG-Probeexport 8.877 B. Kandidat für visuelle Prüfung bei 16/32/64 px sowie auf hellem und dunklem Hintergrund. Windows ICO braucht weiter ein kompatibles PNG. |
| `public/brand/mascot.webp` | 38.352 B, 480 × 480 | Re-Encode bei Q88 brachte nur 1.134 B Einsparung. Aktuelle Datei beibehalten, bis Vergleich der 110-px-Loginanzeige bei 1×/2×/3× ein kleineres Derivat rechtfertigt. Dekodiert etwa 0,88 MiB RGBA. |
| Matrix-Crypto-WASM | 7.790.998 B roh | Größtes Asset des Renderers. Für verschlüsselte Sitzungen notwendig. Distributionskompression und tatsächlichen Ladepfad messen. |
| OCR-WASM-JS und Worker | 4.010.779 B roh zusammen | Eigene Assets, keine allgemeine Startlast für Erkennung. Die ausgelieferte Größe bleibt auch bei deaktiviertem OCR bestehen. Wenn Download-/Paketgröße ein Ziel wird, verifiziertes Nachladen der OCR-Engine separat messen. |
| Matrix-SDK / Hauptbundle / Markdown | 1.268.930 / 359.780 / 282.583 B roh | Für Startzeit relevant ist die tatsächlich geladene und komprimierte Teilmenge. Rohgrößen allein sind keine Ladezeitmessung. |

Bildversuche fanden im Speicher statt. Es wurden keine Dateien ersetzt. Die zwei KoalaChat-Quelldateien in KoalaLanding haben identische Abmessungen und Dateigrößen. Der KoalaPull-Quell-PNG belegt dort 1.544.075 B bei 1.200 × 1.200. Die Astro-Derivate und die tatsächlich übertragene Dateigröße der Landing-Seite wurden separat davon nicht gemessen.

## Upstream-Abgleich

Im Build gemessen wurde Electron 45.5.0. Der offizielle neueste Release zum Auditzeitpunkt war 45.6.0. Das Whisper-Manifest bindet 1.8.2, der offizielle neueste Release war 1.9.6. Die Versionsdifferenz allein belegt keine konkrete Schwachstelle. Ein vollständiger Abgleich von Electron mit Chromium und von Whisper mit GGML benötigt die tatsächlich eingebetteten Build-Revisionen. [Electron 45.6.0](https://github.com/electron/electron/releases/tag/v45.6.0) · [whisper.cpp 1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6)

## Abnahmematrix und verbleibende Messungen

| Bereich | Aktuelle Evidenz | Nächste offene Fälle |
|---|---|---|
| Matrix und Timeline | Synthetischer Benchmark einschließlich Tastatur, Reply-Jump und Wiederherstellung der Raumposition sowie verschlüsselter Benchmark gegen Docker | Mehrere aktive Konten, 20.000+ Events, Medien- und Resize-Sturm, Arbeitssatz über zwei Stunden |
| Updates und Herkunft | Statischer Audit des Desktop- und Add-on-Pfades, vorheriger Test mit Testschlüsseln und offiziellen Paketen | Vollständiges Desktop-Artefakt, Produktionsschlüssel, Schlüsselrotation, Disk-full und Neustart während Umschalten |
| Tresor | Quellcode, vorherige Tests für normale Migration und Wiederherstellung | Wiederholung mit Windows-Profil unter Shared Login, Dateisperren, plötzlicher Prozessabbruch, Crashreste, getrennte Recovery-Prüfungen |
| Medien und RAM | Assetkonvertierung, Heap- und DOM-Stichprobe, 5-MiB-Vault-Probe | Decoder-, GPU-, WASM- und native Heap-Snapshots, parallele 25-MiB-Dateien, Live-Cache-Clear, extrem hohe Kompressionsrate |
| WebRTC | Cleanup im Code und vorangegangener Live-Test mit simulierten Medien | 30–60 Minuten Join/Leave, Gerätewechsel, reale Mikrofone und Lautsprecher, Audioqualität, TURN/NAT-Wechsel, zwei getrennte Netze, Gruppen bis acht |
| Abhängigkeiten | npm-Audit komplett und nur Production, jeweils 0 gemeldete Schwachstellen | Separater Abgleich nativer Electron-, Chromium-, Tesseract- und Whisper-Komponenten mit jeweiligen Advisories und SBOM |
| Bildqualität und Größe | Gemessene kodierte Größen und Pixelabweichung des Icon-Prototyps | Sichtvergleich bei UI-Größen, DPI und hellem/dunklem Hintergrund, KoalaLanding getrennt prüfen |

Priorität für die Freigabe: volle Desktop-Artefaktsignatur, nachgewiesener OCR-Patchstand, eindeutige Kontobindung des Medien-IPC, geprüfte Discovery-Weiterleitungen und Cache-Invalidierung. Danach Soak- und Negativtests für OCR-Worker, Vault und Anrufe. Der aktuelle Audit liefert eine messbare Baseline und konkrete Befunde. Eine vollständige Abnahme aller Edge Cases setzt die offenen Testbedingungen voraus.
