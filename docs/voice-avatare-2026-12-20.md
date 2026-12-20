# Koala-Voice-Avatare und Whisper-Qualität

## Voice-Avatare

Pro Teilnehmer lässt sich über das Headset-Symbol zwischen regulärem Avatar und Koala umschalten. Die Wahl wird im eigenen Profil gespeichert und gilt auch in der kompakten Sprecherleiste. Der aktuelle Koala verwendet das vorhandene Standbild mit einem Headset. Bei aktiver Sprache erscheinen ein Rahmen, ein Pegelsymbol und eine dezente Mundbewegung. Die Einstellungen für reduzierte Bewegung lassen Rahmen und Symbol aktiv.

Die Anzeige arbeitet mit den Mikrofonspuren, die der jeweilige Call-Manager dem Teilnehmer zuordnet. MatrixRTC verwendet ausschließlich die LiveKit-Quelle `Microphone`. Direkt und Mesh verwenden die einzelnen WebRTC-Mikrofonspuren ihrer verbundenen Gegenstellen. Ein gemeinsamer AudioContext analysiert die vorhandenen Tracks ohne Tonausgabe, KI oder WebRTC-Stats-Abfragen. Eine Meldung braucht zwei aktive Samples im Abstand von 40 ms und bleibt bis zu 360 ms über eine kurze Pause sichtbar. Ein stummer, ersetzter oder entfernter Track verliert seine Anzeige.

## Lokale Anrufwiedergabe

Der alte Boost multiplizierte das empfangene Signal bis zum Faktor drei. Ein synthetischer Mikrofoneinstieg mit 0,44 Spitzenpegel erreichte schon bei ausgeschalteten Call-Tönen 1,32 vor dem Ausgang. Das 4096-Sample-Fenster enthielt 1852 Samples über Vollskala. Der alte Boost las außerdem einen einzelnen Track aus dem Sammelstream. In der Gegenprobe fehlte der 1200-Hz-Bildschirmton bei aktivem Mikrofon. Der Klingelstopp beendete das Wiederholungsintervall, bereits terminierte Töne blieben hörbar.

Die Wiedergabe nimmt jetzt jede empfangene Audiospur genau einmal in ihren lokalen Graphen auf. Mikrofone erhalten einen eigenen Sprachpfad. Freigabestimmen beziehungsweise freigegebener Systemton laufen über den unveränderten Freigabepfad vor dem gemeinsamen Ausgang. Der Ausgang lässt moderate Pegel linear passieren und begrenzt Spitzen weich. Verfügbare Call-Töne laufen separat an den gemeinsamen Ausgang und erhalten den eingestellten Tonpegel bis 100 %. Beim Übergang aus dem Klingeln werden geplante Töne abgebrochen. Die Signalverarbeitung erfasst keine Sendedaten und keine Mitschriftspuren.

Unter „Sprache & Video“ stehen neben der Ausgabelautstärke ein optionaler Sprachkompressor und ein 80-Hz-Hochpass für Stimmen. Beide starten ausgeschaltet. Der Kompressor dämpft oberhalb von −16 dBFS mit 1,8:1 und ohne automatische Nachverstärkung. Pegel- und Effektwechsel laufen über 25-ms-Übergänge. „Wiedergabe zurücksetzen“ stellt 100 % und beide Effekte aus.

| Synthetische Messung am Ausgang des Renderer-Audiographen | Vorher | Nachher |
| --- | ---: | ---: |
| Startspitze bei 300 % mit Mikrofon allein | 1,320 | 0,958 |
| Samples über Vollskala im Startfenster | 1852 / 4096 | 0 / 4096 |
| Leiseres Signal nach dem Einstieg bei 300 % | 0,360 | 0,360 |
| Startspitze mit Annahmeton | — | 0,960 |
| Klingelrest im Messfenster nach Abbruch | 0,218 | 0 |

Der Sprachhochpass senkte das synthetische Rumpeln bei 45 Hz um 8 dB. Der unabhängige Freigabeton blieb bei −38 dB. Der Kompressor reduzierte die gemischte Spitze von 0,739 auf 0,620. Das aufgezeichnete Frequenzband des Freigabetons blieb dabei bei −25 dB. Die Messung liegt vor dem Betriebssystem-Ausgabegerät und bewertet Signalpegel und den synthetischen Einsatz.

## Warum Whisper im Call schlechter als manuell erkennt

Mit sechs echten FLEURS-Aufnahmen und identischem Windows-Whisper `1.1.0` lagen komplette WAV-Dateien bei 18 Wortfehlern aus 128 Wörtern. Die Call-Segmentierung kam nach der Pegelanpassung auf 51. Die Verkürzung und Unterteilung der Sprache vor der Erkennung sind damit messbar. Kanal, Spracheinstellung, Modellgröße und Modell-Quantisierung müssen bei weiteren Vergleichen jeweils konstant gehalten werden. [Messprotokoll des Release-Kandidaten](mitschrift-release-kandidat-2026-12-20.md) · [FLEURS, CC BY 4.0](https://huggingface.co/datasets/google/fleurs)

Ein Offline-Prescan vor demselben Segmentierer senkte die Zahl von 51 auf 32 Wortfehler. Getestet wurden ein 75-Hz-Hochpass und Pegelausgleich anhand des 90. Perzentils der 20-ms-RMS-Fenster, begrenzt auf Faktor vier und 0,9 Spitzenpegel. Der Test nutzt die vollständigen Dateien und dient als Vergleich für die Nachbearbeitung. Für die Live-Mitschrift wäre ein Pegelausgleich aus dem bereits gehörten Audio zu prüfen. Der Prescan blieb ein Laborexperiment.

1. **Spracherkennung vor dem Schnitt.** Eine echte VAD wie Silero gegen den aktuellen energetischen Filter vergleichen. Vor- und Nachlauf verwenden, schwache zusammenhängende Sprache behalten und nur sicher stille Bereiche kürzen. VAD mit getrennten Sprecherspuren, Überlappungen und Neben­geräuschen testen. [Whisper.cpp VAD](https://github.com/ggml-org/whisper.cpp#voice-activity-detection-vad)
2. **Kontext und Nachlauf.** Live etwas Kontext pro Sprecher mitführen, Überlappungen an Zeitmarken deduplizieren und nach dem Auflegen optional eine längere, zusammenhängende Erkennung derselben Mikrofonspur ausführen. Live-Latenz und finale Wortfehlerquote getrennt ausweisen. [Whisper.cpp Streaming-Beispiel](https://github.com/ggml-org/whisper.cpp/tree/master/examples/stream)
3. **Filter einzeln messen.** Ein sanfter Hochpass gegen Rumpeln und ein begrenzter Pegelausgleich können vor der VAD helfen. Bereits aktive WebRTC-Rauschunterdrückung, Echounterdrückung und automatische Verstärkung jeweils einzeln vergleichen. Fehlende Wörter lassen sich durch nachträgliche Textkorrektur nicht zuverlässig zurückgewinnen.
4. **Modelle als Qualitätsstufen vergleichen.** KoalaChat nutzt `ggml-base-q5_1.bin`. Multilinguales `small` als erster Qualitätsvergleich, dann `large-v3-turbo` für Geräte mit ausreichendem Durchsatz. Pro Modell dieselben Aufnahmen, Sprachen und Segmente prüfen. Eigennamen, Zahlen, kurze Antworten, Wortfehler, Halluzinationen und Dauer des Rückstands messen. Modellwechsel gehören in den signierten Erweiterungskatalog. [Offizielle Whisper.cpp-Modellliste](https://github.com/ggml-org/whisper.cpp/blob/master/models/README.md)

## Abnahme

- Verbunden auf Windows geprüft: MatrixRTC 1:1, MatrixRTC-Gruppe mit drei Geräten, Legacy-Direktanruf und Legacy-Mesh mit drei Geräten. Kurzes 180-ms-Signal, gleichzeitige Sprecher, leiser Grundpegel, Mute mitten im Signal, Bildschirmton bei stummen Mikros, reduzierte Bewegung und Wiederverbindung nach Unterbrechung des LiveKit-Signalkanals.
- Am tatsächlichen Renderer-Ausgang des verbundenen Empfängers: beide Mic-Frequenzen und geteilter 1200-Hz-Ton bei 100 % und mit Boost. Während einer laufenden Freigabe wurde das Ausgabegerät gewechselt. Im Mesh blieben beide Empfängerspuren bei 100 % und 200 % vorhanden. Die native Audio-Wiedergabe war beim aktiven Mischpfad stumm.
- Die Bildfolge liegt lokal unter `.local/transcription-check/2026-12-20-voice-evidence`. Geprüft wurde mit unsichtbaren Electron-Testfenstern und synthetischen Quellen. Native Systemtonaufnahme, macOS-Hardware und die subjektive Verständlichkeit der ersten Silbe an physischer Hardware bleiben offen.
- `npm run typecheck`, `npm run build` und `git diff --check` bestanden. Playwright meldete 15 bestandene Tests in `test/matrixrtc.spec.ts`, `test/voice-and-calls.spec.ts` und `test/audit-lifecycle.spec.ts`. Der MatrixRTC-Test prüfte auch den Wiedergabe-Reset auf 100 % mit beiden Effekten ausgeschaltet.
