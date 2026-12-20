# Whisper-Qualität in 0.11

Live werden in jeder Mikrofonspur ein 75-Hz-Hochpass und ein begrenzter Pegelausgleich vor der Abschnittserkennung angewendet. Die Erkennung behält 360 ms Vorlauf und bis zu 320 ms Nachlauf. Ab 160 ms Sprachanteil kann ein Abschnitt verarbeitet werden. Erzwungene Schnitte übergeben bis zu 600 ms Kontext an die nächste Erkennung und entfernen erkannte Wiederholungen an der Zeitgrenze.

Silero v6.2.0 prüft optional die Kandidatenfenster im vorhandenen lokalen Whisper-Prozess. Base bleibt voreingestellt. Small und Large v3 Turbo können in den Mitschrift-Einstellungen hinzugefügt werden. Die Sprachwahl Deutsch, Englisch oder Automatik gilt für die gesamte laufende Mitschrift. Die Modelle werden beim Download gegen den signierten Erweiterungskatalog geprüft. [Whisper.cpp VAD](https://github.com/ggml-org/whisper.cpp#voice-activity-detection-vad) · [Whisper.cpp-Modelle](https://github.com/ggml-org/whisper.cpp/blob/master/models/README.md)

Nach dem Auflegen kann die Mitschriftverwaltung aus verschlüsselt aufbewahrten Mikrofonabschnitten ein zweites Dokument schreiben. Sie setzt benachbarte Abschnitte einer Spur anhand der ursprünglichen Zeitmarken zusammen, bis zu 28 Sekunden pro Fenster. Der Pegelausgleich verwendet das gesamte Fenster. Gespeichert werden die neuen Zeilen und die vorhandenen Marker. Protokoll und Zusammenfassung des ersten Durchlaufs bleiben als ursprüngliches Dokument erhalten. Audio ohne Zeit- und Sprechermetadaten wird dabei nicht verwendet.

## Windows-Referenzmessung

Sechs gleichbleibende FLEURS-Sprachaufnahmen, drei DE und drei EN, mit 128 Referenzwörtern. Die Whisper-Erweiterung lief im Windows-AppContainer. Die geschätzte Zeit zur ersten Zeile enthält Segmentfreigabe und lokale Dekodierung. Sie enthält keinen realen Netzwerktransport und keine UI-Renderzeit. Die Voll-WAV-Zeilen messen unbearbeitete vollständige Testdateien als Referenz für einen zusammenhängenden Durchlauf. [FLEURS, CC BY 4.0](https://huggingface.co/datasets/google/fleurs)

| Variante | Wortfehler | Erste Zeile im Schnitt | Dekodierung je Aufnahme im Schnitt |
| --- | ---: | ---: | ---: |
| Bisherige Call-Segmentierung, Base | 51 | — | — |
| Begrenzter Live-Pegelausgleich, Base | 30 | 10,1 s | 1,3 s |
| Live, Base mit Silero | 29 | 10,3 s | 1,6 s |
| Live, Small | 18 | 12,3 s | 3,8 s |
| Live, Small mit Silero | 16 | 12,0 s | 3,5 s |
| Live, Large v3 Turbo mit Silero | 16 | 20,7 s | 13,7 s |
| Voll-WAV, Small | 9 | — | 3,1 s |
| Voll-WAV, Large v3 Turbo | 9 | — | 11,7 s |

Die Base- und Small-Live-Werte stammen aus der Nachmessung der endgültigen Pegelaufbereitung. Die Turbo- und Voll-WAV-Werte stammen aus der ersten Messreihe.
