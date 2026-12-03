# KoalaChat Desktop – Folgeaudit vom 3. Dezember 2026

Geprüft wurde der Windows-Desktop-Arbeitsbaum. Der [Erstaudit](desktop-performance-security-audit.md) dokumentiert die vorherigen Befunde zu Paketintegrität, Matrix-Discovery, Medien-IPC, Tresor, OCR und Erweiterungen. Dieser Bericht erfasst die zusätzlichen Fehler, Änderungen und Messungen.

## Behobene Befunde

| Bereich | Befund | Korrektur |
|---|---|---|
| Anrufende | Die lokale Aufnahme lief bis zur Matrix-Antwort weiter. Eine spät bestätigte Berechtigung konnte nach dem Auflegen noch einen Anruf starten. | Auflegen und Ablehnen geben lokale Ressourcen vor dem Netzwerkaufruf frei. Verspätete Kamera- und Mikrofonstreams werden gestoppt. Überholte Peer-Callbacks verändern keine neuere Verbindung. |
| Bildschirmfreigabe | Parallele Picker und fehlgeschlagene Track-Wechsel konnten aktive Aufnahmen ohne passende UI hinterlassen. | 1:1 und Gruppe erlauben je Sitzung einen Wechsel. Provisorische Tracks werden bei Abbruch, Anrufende oder Fehler gestoppt. Die Gruppe versucht bei einem Teilfehler die Kamera für alle Teilnehmer wiederherzustellen. |
| Audio-Eingang | Überlappende Gerätewechsel konnten alte Audiotracks behalten oder unterschiedliche Tracks an Teilnehmer senden. | Wechsel laufen je Anruf nacheinander. Auflegen stoppt auch provisorische Audio-Tracks. Stummschalten wirkt während des Wechsels auf den bisherigen und den provisorischen Track. |
| Anrufsignale | Die Sammlung verarbeiteter Ereignis-IDs wuchs unbegrenzt. Kandidaten konnten in einem einzelnen Ereignis unbegrenzt übergeben werden. | 4.096 Ereignis-IDs, 256 Kandidaten je Ereignis und Bindung laufender Signale an die Raum- und Anruf-ID. |
| PIN und Tresor | Das Sperren beendete laufende Aufnahmen je nach Profil erst nach dem Speichern oder gar nicht. Neue Vorschauen konnten bei geschlossenem Fenster erscheinen. | Deckende Sperransicht wird sofort eingeblendet. Anrufe und Sprachaufnahme enden sofort. Neue Windows-Vorschauen und Klingeltöne bleiben während der Sperre aus. Badge-Zähler werden weiterhin aktualisiert. Der PIN sperrt die Oberfläche. Der separate Tresor verschlüsselt das persistierte Profil. |
| LLM | Eine verzögerte Profilabfrage konnte nach einem Reset wieder alte Daten übernehmen. Raumbezogene Trigger-Zeitstempel blieben unbegrenzt im Speicher. | Die Generation einer Abfrage wird beim Reset entwertet. Trigger-Historien sind begrenzt und werden beim Reset geleert. |
| Medien | Eine zulässige Audiodatei zwischen 24 und 25 MiB konnte direkt nach dem Erstellen der Objekt-URL aus dem Cache fallen. Der Bildpfad kopierte Dateien unnötig. | Cache-Grenze an das 25-MiB-Anhangslimit gekoppelt. Übergröße vor Blob-Erzeugung verworfen. Ein ArrayBuffer-View vermeidet eine zusätzliche Kopie aus dem Medienpfad. Die Bildkompression verwendet die bestehende Datei als Blob-Quelle und prüft das erzeugte Format. |

## Speicher und Reaktionszeit

Synthetische Electron-Räume mit 100, 1.000 und 5.000 Nachrichten. AMD Ryzen 7 7800X3D, Windows 11 Build 26200, Electron 45.5.0, Node.js 24.22.3. Erzwungene JavaScript-GC vor jeder Stichprobe. Die Leerlaufkontrolle benutzt dieselben Wartezyklen ohne Raumwechsel.

| Lauf | JS-Heap | Renderer-Arbeitssatz | Private Renderer-Bytes | DOM-Knoten |
|---|---:|---:|---:|---:|
| Leerlauf, 96 äquivalente Zyklen | +0,26 MiB | +4,70 MiB | +4,19 MiB | 4.583 → 4.583 |
| 96 Wechsel mit Scrollen | +0,34 MiB | +16,57 MiB | +15,69 MiB | 4.583 → 4.582 |
| 480 Wechsel mit Scrollen | +2,54 MiB | +50,76 MiB | nicht aufgezeichnet | 4.583 → 4.582 |

Im 480er-Lauf lagen die synthetischen Raumwechsel bei 19,4–21,2 ms Median und 25,7–34,9 ms p95. Die Timeline mountete maximal sieben Nachrichtenzeilen. Der Windows-Arbeitssatz wuchs auch nach dem Aufwärmen weiter. Die Messung belegt weder eine eindeutige native Ursache noch einen stabilen Grenzwert. Archivierte Messdaten liegen lokal unter `.local/audit-final-{idle,active,long}.log`.

Ein zusätzlicher 480-Zyklen-Vergleich zeichnete private Bytes auf. Mit gewöhnlicher Electron-Konfiguration stiegen sie um 43,19 MiB, mit Startparameter `--disable-gpu` um 43,62 MiB. Der JS-Heap stieg um 0,84 bzw. 0,90 MiB. Das gemessene Wachstum bleibt ohne Hardwarebeschleunigung bestehen. Die Vergleichsläufe starteten seriell mit frischen Profilen. Andere Tests liefen zeitweise auf demselben Rechner, daher sind die Kontrollläufe für die Speicherzuordnung geeignet und die Zeitmessungen oben stammen aus dem davor isoliert gestarteten Lauf.

Bei gleicher Zykluszahl stiegen die privaten Renderer-Bytes bei **reinen Raumwechseln um 38,24 MiB** und bei **reinem Scrollen um 35,55 MiB**. Der JS-Heap stieg um 0,92 bzw. 0,81 MiB. Damit lässt sich das Wachstum bereits beim Scrollen in einem einzelnen Raum auslösen. Eine Profil- oder Kontowechsel-Ursache ist für diesen Workload entbehrlich. Die Versuche zeigen die gemeinsamen Rendererpfade als nächste sinnvolle Stelle für native Allokationsprofile. Logs: `.local/audit-native-{hardware,software,switch-only,scroll-only}.log`.

Die beiden ausgelieferten Markenbilder beanspruchen zusammen 51.608 Byte (`mascot.webp` 38.352 Byte, `icon.png` 13.256 Byte). Der Decoder prüft Bildabmessungen vor dem Dekodieren. Dateigrößen sagen nichts über dekodierte Texturen oder deren Verweilzeit aus.

## Funktionsprüfung

- `KOALA_TEST_EXTENSION_UPSTREAMS=1` und `npm.cmd run verify`: Typprüfung, Build und **42/42** Playwright-Tests gegen das lokale Docker-Labor und gezielte Testserver. Abgedeckt sind unter anderem Matrix-E2EE, Mehrkontenbetrieb, Sperre mit falscher PIN, Benachrichtigungen, Medien, Aufnahme und lokale OCR. Die vier neuen Lifecycle-Tests decken verspätete Mikrofonfreigabe, fehlgeschlagenen Display-Track, LLM-Reset und Nachrichten unter PIN ab. Der Medienrandfall prüft, dass die Objekt-URL für exakt 25 MiB lesbar bleibt.

- `npm.cmd run test:external -- --calls --all-accounts`: auf `matrix.gozdzik.online` mit vier vorhandenen Testkonten bestanden. Verschlüsselte Direkt- und Gruppennachrichten, Editieren, Bild-Upload und Download, 1:1-Audio und Video, Drei-Personen-Anruf, Wiedereintritt und Bildschirmfreigabe.
- Nachtest am 3. Dezember 2026 nach der Korrektur der Anrufsignalisierung unter Rate-Limit: `npm run test:external -- --calls --all-accounts` auf `matrix.gozdzik.online` bestanden. Kommuniziert wurde nur zwischen den vier Testkonten. Der Lauf umfasste einen privaten, nicht veröffentlichten Direktchat und eine neue private Testgruppe, die alle Konten am Ende verlassen. Aufeinanderfolgende Direktanrufe (Audio, Video, verpasster Anruf im Eingang), Vierer-Gruppenchat und Dreier-Gruppenanruf mit Wiedereintritt und Freigabe bestanden. Medien kamen aus simulierten Geräten, eine Abnahme mit echter Hardware bleibt offen.

## Erweiterungen und Abhängigkeiten

- `npm.cmd run test:extensions -- --defender` prüfte signierten Katalog im Test, gepinnte Prüfsummen von Whisper-Runtime und -Modell sowie beide OCR-Modelle. Defender meldete keinen Fund. Die offizielle Whisper-Runtime transkribierte die Probe im Windows-AppContainer.
- Beschädigtes Archiv und abgebrochener Download hinterließen keine installierten Dateien. Der AppContainer verweigerte im Test den Zugriff auf eine private Datei und einen lokalen TCP-Dienst.
- npm-Audit für alle Abhängigkeiten und mit `--omit=dev` meldete jeweils null bekannte Schwachstellen. Die Prüfung umfasst die npm-Meldungen. Die eingebetteten nativen Binärdateien haben eigene Versions- und Advisory-Pfade.

## Grenzen der Abnahme

- Windows sammelt je nach Einstellungen bereits zugestellte Benachrichtigungen in seiner Historie. Die PIN-Sperre unterbindet neue Vorschauen. Betriebssystem-Spuren, Crashdumps und Auslagerung beim gemeinsam verwendeten Windows-Login wurden hier nicht vollständig forensisch geprüft.
- Der installierte OCR-WASM-Kern bleibt bei der bereits eingerichteten Einzelsprache je Erkennung. Tesseract nennt 5.5.4 als korrigierte native Version für die Mehrsprachen-Schwachstelle. Der Austausch gegen einen WASM-Build mit nachgewiesenem Patchstand bleibt offen. [Tesseract-Advisory](https://github.com/tesseract-ocr/tesseract/security/advisories/GHSA-jrf4-mx9r-v94h) · [tesseract.js-core-Releases](https://github.com/naptha/tesseract.js-core/releases)
- Externe Anrufprüfungen liefen stumm mit synthetischen Geräten. Bluetooth, physische Ein- und Ausgabegeräte, Hörqualität, Standby und getrennte Hardware-Netze bleiben offen.
