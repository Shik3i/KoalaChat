# KoalaChat Desktop – nächste Produkt- und Engineering-Meilensteine

## Reihenfolge vor der Alpha

1. **Vertrauensgrenzen abnehmen.** Archivsignatur, Konto- und Routenbindung für Medien, IP-gebundene Discovery und Cache-Invalidierung wurden umgesetzt. Erst eine OCR-Engine mit belegtem Patchstand freigeben. Freigabekriterien sind ein überprüfbarer Paketbuild und separate Tests für zwei Konten auf demselben Homeserver, beschädigte Dateien und zulässige Discovery-Weiterleitungen.
2. **Speicherwachstum auf den Verursacher zurückführen.** Reproduzierbarer Windows-Soak mit Start, Leerlauf, 500 Raumwechseln, Pagination und Medien. Private Bytes, Renderer-Heap, WASM, GPU/Decoder und Objekt-URLs getrennt beobachten. Nach einer Aufwärmphase keine dauerhafte Steigung über weitere Zyklen als Ziel. Grenzwerte nach zwei Serien auf Referenzhardware festlegen.
3. **Anrufe mit echter Hardware abnehmen.** Mikrofon-/Ausgabewahl, Testton, Klingellautstärke, Bluetooth-Profilwechsel, USB-Verlust, Standby, zwei getrennte Netze, TURN-Pfad und Bildschirmfreigabe. Drei Teilnehmer als bestehende Testabdeckung verwenden, vier bis acht als Freigabematrix testen. Stummgeschaltete Simulation und Hörprüfung getrennt protokollieren.
4. **Update-Betrieb vervollständigen.** Offline verwalteter Schlüssel, dokumentierte Rotation, signierter Katalog auf dem offiziellen GitHub, revisionssicherer Updatepfad und Test des letzten brauchbaren Stands. Bei einem kompromittierten Schlüssel muss die App eine klare Sperr- und Wiederherstellungsgeschichte haben. Releases auf unveränderliche Assets binden.

## Sicherheit und Datenschutz

| Priorität | Nächster Schritt | Konkrete Abnahme |
|---|---|---|
| P0 | **Gerätevertrauen verständlich machen.** Bestehende Matrix-QR-Verifikation und Cross-Signing in einem Kontakt- und Gerätezustand zusammenführen. Änderungen am Identitätsschlüssel mit Zeitpunkt und klaren Aktionen anzeigen. Signal zeigt, wie verständlich man Schlüsseländerungen und den Unterschied zwischen Schlüssel- und Personenverifikation erklären kann. | Neuinstallation, neues eigenes Gerät, geänderter Kontakt-Schlüssel, verlorenes Gerät, unbekanntes Gerät und wiederhergestellte Sicherung. Ein Homeserver ohne zusätzliche Transparenzfunktion darf keine entsprechende Zusicherung auslösen. |
| P0 | **Tresor und Wiederherstellung abnehmen.** Test der Migration mit Abbruch an jedem Dateisystemschritt. Kapazitätsgrenzen, Schlüssel aus dem Speicher entfernen, Lock bei Sleep, Sperrbildschirm für Tray- und Benachrichtigungseinstiege. Wiederherstellungsschlüssel einmal sichtbar machen und Bestätigung verlangen. | Gemeinsames Windows-Login, Prozessabbruch, Dateisperre, volle Platte, beschädigter Datensatz, falscher Schlüssel, Neustart. Datenreste in App-Caches, exportierten Dateien, Logs und temporären Ordnern separat erfassen. |
| P1 | **Privatsphäre pro Konto und Raum.** Bestehende Lese-/Schreibindikatoren, Vorschauen und Benachrichtigungsregeln in einem konsistenten Bereich bündeln. Tray und Windows-Benachrichtigungen bei Sperre standardmäßig ohne Inhalt. Externe Transkription und LLM-Aufrufe zeigen Ziel und Datenumfang vor Ausführung. | Vorschau aus bei Sperre, getrennte Konten, anonymisierbare Diagnose, keine ungefragten Link- oder Bildabrufe im geschützten Modus. |
| P1 | **Lokaler Aufnahmeschutz unter Windows 11.** Eine Einstellung gegen Erfassung im eigenen System prüfen. Beim Teilen des KoalaChat-Fensters und bei unterstützender Technik die Auswirkungen sichtbar machen. | Recall-/Screenshot-Test, Bildschirmfreigabe, App-Wechsler, Remote Desktop und Screenreader. In der Einstellung den tatsächlichen Schutzumfang erklären. [Signal zu Screen Security](https://signal.org/blog/signal-doesnt-recall/) |
| P1 | **Metadaten verständlich machen und minimieren.** Signal Sealed Sender ist ein Vorbild für das Ziel. Bei Matrix bleiben Absender, Räume und weitere Zustellmetadaten vom Protokoll und den beteiligten Homeservern abhängig. KoalaChat kann lokal Preview-Abrufe, Diagnose, Präsenz und Ausgabespuren reduzieren. | Netzwerkcheck für externe Medien, Präsenz, Tippmeldungen und Lesequittungen bei an- und ausgeschalteten Optionen. IP-Schutz bei Anrufen nur bei nachweislich relay-only aufgebautem Pfad ausweisen. |
| P1 | **Sicherungen aus Anwendersicht.** Matrix-Raumschlüssel, lokale verschlüsselte Entwürfe und optionaler Export bleiben eigene Wiederherstellungsfälle. Einen Assistenten bauen, der vor dem Geräteverlust den Sicherungszustand erklärt und einen Test-Restore ermöglicht. | Leeres Gerät, richtiger und falscher Recovery-Code, Sicherung aus älterer Version, Export ohne lesbare Zwischendatei. |
| P2 | **Sicherheitswartung.** Formales Bedrohungsmodell für Main, Renderer, nativen Worker und Matrix-Server. Herkunft und Versionen von Electron/Chromium, Tesseract, Whisper und GGML in einer SBOM erfassen. Security-Kontakt und reproduzierbare Freigabe aufsetzen. | Bei jeder Freigabe Auslieferungsartefakt, SBOM, Abhängigkeitsprüfung, Artefaktsignatur und getestetes Rollback nachvollziehbar. |

Quellen für die Produktideen: [Signal Automatic Key Verification](https://signal.org/blog/automatic-key-verification/) · [Signal Sealed Sender](https://signal.org/blog/sealed-sender/) · [Signal Secure Backups](https://signal.org/blog/introducing-secure-backups/) · [Matrix Client-Server API](https://spec.matrix.org/latest/client-server-api/)

## Flüssige Oberfläche und Leistung

| Priorität | Nächster Schritt | Erfolgskriterium |
|---|---|---|
| P0 | **Interaktionsbudgets messen.** Start, Raumwechsel, 20.000 Nachrichten, Scrollen, Bearbeiten/Löschen, aktive Anrufe und drei parallele große Transfers als feste Workloads. | p50/p95/p99 und schlechteste Frames erfassen. 16,7 ms als Ziel für einzelne Frames auf dem Referenzsystem, separate Budgets für Raumwechsel und I/O. Keine Funktionsverluste oder größere Speicherpeaks als Preis einer Beschleunigung. |
| P0 | **I/O vom Hauptprozess trennen.** Anhangsdaten an einer begrenzten Queue verarbeiten. Binäres Vault-Format mit Migration für Altbestand entwerfen. Puffer nach Größe und paralleler Arbeit budgetieren. | Während drei Transfers bleibt der Editor bedienbar. Abbruch hinterlässt weder Klartextdateien noch Endzustände, die nach Neustart irreführend sind. |
| P1 | **Timeline-Zustände konsistent animieren.** Senden, bearbeitet, fehlgeschlagen und gelesen mit kurzen Statuswechseln. Beim Löschen die Zeilenhöhe und Scrollposition respektieren. Tippindikator mit stabiler Breite. Oberflächenanimationen vorrangig über Opazität und Transform. | Keine Sprünge bei Nachladen, Löschen, Reply-Jump oder Medien. Fokus folgt sinnvoll, Tastatur bleibt nutzbar. Dichte, Schriftgröße, reduzierte Bewegung und Systemvorgabe funktionieren. |
| P1 | **Suche auf große, mehrsprachige Profile auslegen.** Normalisierung je Dokument vorrechnen, Treffer früh beschränken, lange Texte im Eingabepfad und Updates aus dem Index messen. Sortierung und Offline-Ergebnisse beibehalten. | Seltene und häufige Begriffe, Umlaute, mehrere Konten, Zeitraumfilter, laufender Sync, Löschen sowie schnelle Folgeeingaben. |
| P1 | **Bild- und Medienbudgets festlegen.** Icon in kleinen Größen und auf hellem/dunklem Hintergrund testen. Maskottchen und Landing-Derivate nach tatsächlicher Anzeigegröße ausliefern. Erkennung und Bildeditor erst bei Nutzung initialisieren. | Roh-, übertragene und dekodierte Größe getrennt messen. Kein Pixelverlust in kleinen Icons, keine unnötige Neucodierung von bereits effizienten Uploads. |

Quellen: [Discord Engineering zu Performancebudgets](https://discord.com/blog/how-discord-maintains-performance-while-adding-features) · [MDN zu reduzierter Bewegung](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/%40media/prefers-reduced-motion)

## Fehlende oder ausbaufähige Produktfunktionen

- **Anrufdiagnose für Nutzer.** Eingangspegel vor Anruf, Testton, sichtbarer Gerätewechsel, verständlicher Status bei Wiederverbindung, freiwilliger Diagnoseexport ohne Raum-/Kontokennungen.
- **Benachrichtigungsprofile.** Arbeitszeit, Ruhezeit und „nur Erwähnungen“, pro Konto und Raum. Bestehende Regeln wiederverwenden. Vorlagen direkt in den Einstellungen ausprobieren.
- **Medienverwaltung.** Größen nach Cache und Profil anzeigen, Uploadwarteschlange pausieren und fortsetzen, gezieltes Löschen sowie optionales lokales Archiv. Anhänge aus älteren Chats bleiben entsprechend den Matrix-Aufbewahrungsregeln behandelbar.
- **Gruppenanrufe über das Peer-Mesh hinaus.** Einen Matrix-kompatiblen SFU- und E2EE-Pfad erst prüfen, wenn der Acht-Personen-Test den Bedarf belegt. Ein Infrastrukturprojekt mit klaren Schlüssel-, Bereitstellungs- und Interoperabilitätstests. [Signal zu verschlüsselten Gruppenanrufen](https://signal.org/blog/how-to-build-encrypted-group-calls/)
- **Offizielle optionale Erweiterungen.** OCR-Sprachwahl, lokale Untertitel und Transkripte, lokal begrenzte Bildwerkzeuge. Pro Erweiterung Speicherbedarf, Quellen, Berechtigungen und Offlinefähigkeit anzeigen. Gast-Code erst nach einer getrennt abgenommenen Rechte- und Laufzeitgrenze.
- **Plattformfolge.** Windows-Desktop zuerst. Web und Android folgen nach der Alpha-Abnahme mit eigenen Vertrauens-, Bedienungs- und Gerätetests.

## Status der Auditkorrekturen

| Befund | Änderung und Restabnahme |
|---|---|
| Archivsignatur | Der Build erzeugt ein vollständiges Archiv und signiert dessen SHA-512. Ein isoliertes Windows-Paket mit Testschlüssel wurde gebaut, verifiziert und auf EXE, Launcher und Katalog geprüft. Die produktive Signatur und der produktive Erweiterungsschlüssel gehören zur Freigabe. |
| Konto, Discovery und Medien-Cache | Der Desktop bindet Downloads an Benutzer, Gerät und Homeserver-Route. Redirects der Discovery werden einzeln geprüft, die Verbindung verwendet eine der zuvor geprüften IP-Adressen und Well-known wird beim Lesen begrenzt. Cache-Generationen trennen vorherige und neue Anfragen. |
| OCR | Ein Job besitzt den Worker von Beginn an und terminiert ihn auch bei Initialisierungsfehler oder Abbruch. Pro Job läuft eine Sprache als unmittelbare Minderung des Mehrsprachigkeitsbefunds. Der eingebettete OCR-Kern braucht weiterhin ein verifiziertes Patch-Upgrade. |
| Tresor und Mediendownload | Anhänge werden asynchron gelesen und geschrieben. Im passwortgeschützten Vault nutzt das neue Format authentifizierte Binärdaten. Migrierte Base64-Bestände bleiben lesbar. Ein Profilwechsel sperrt die endgültige Übernahme oder Rückgabe. Der Desktop beschränkt parallele Mediendownloads und füllt bei verlässlicher Länge einen einzelnen Zielpuffer. Die Systemverschlüsselung älterer ungeschützter Profile verwendet weiterhin Base64. |
| Icons, Timeline und Suche | Das Desktop-Icon beansprucht 13.256 statt 77.659 Byte. Die mittlere Farbabweichung beim Vergleich auf hellem und dunklem Hintergrund bei 16, 32 und 64 Pixeln lag je Kanal unter 1 von 255. Die Timeline virtualisiert ab 81 Beiträgen und vermeidet Wiederaufbau bei unveränderten Listen. Der Suchpfad verwendet normalisierten Text wieder und baut Snippets erst für die sichtbaren Ergebnisse. |
| Renderer-Wachstum | Nach 480 Raumwechseln stieg der Arbeitssatz im ersten Remediation-Lauf um 36,45 MiB. Im Audit waren es 51,44 MiB. Ein explorativer Chromium-Trace über 96 Wechsel ordnet das Wachstum vor allem GPU-Transferpuffern (+15,75 MiB), Blink-GC-Allokator (+10,25 MiB) und malloc (+7,91 MiB) zu. V8 stieg um 0,84 MiB. Die Kategorien können gemeinsame Speicherbereiche enthalten. Ob die Größen nach längerer Ruhe wieder sinken, bleibt offen. Der Trace liegt in `.local/remediation-memory-trace.json`. |

Der Vergleichslauf mit derselben synthetischen Fixture lieferte für 100 Nachrichten 27,6 ms Median statt 54,4 ms und 6 statt 100 gemountete Zeilen. Bei 5.000 Nachrichten sank der Median von 31,2 auf 27,8 ms. Die Suche lag bei 18,9 statt 24,8 ms. Das sind einzelne Vergleichsläufe, keine Aussage über die Streuung auf anderen Rechnern. Im geschützten Vault beansprucht ein 5-MiB-Anhang im neuen Recordformat 5.242.931 statt 6.990.536 Bytes, rund 25 % weniger. Die letzte Messung vor der Änderung am Attachment-Vault zeigte einen höheren Median für den 5-MiB-Schreibpfad und den Offline-Neustart. Die Laufzeit beider Pfade bleibt getrennt von den Timeline-Gewinnen zu messen.

Die lokale Docker-Gesamtsuite bestand 36 Tests. Darunter waren Cache-Löschung bei laufender Anfrage, Prüfung alter und neuer Vault-Records und signierte OCR-Updates. Auf `matrix.gozdzik.online` bestand der Lauf mit vier Testkonten, einschließlich verschlüsseltem Bildtransfer mit lokaler OCR, Direktanrufen und Dreier-Gruppenanruf. Anrufmedien waren simuliert. Die abschließend erweiterte IP-Adressklassifikation wurde separat mit zehn lokalen und öffentlichen Adressfällen sowie einer öffentlichen Discovery-Abfrage am echten Matrix-Host geprüft.

## Reproduzierbare Renderer-Messung

Nach `npm.cmd run build` startet `node scripts/benchmark-timeline.mjs --check --memory=scroll` einen isolierten Electron-Test mit 480 Scrollzyklen. `--memory=idle`, `--memory=switch` und `--memory=combined` verwenden dieselbe Taktung und jeweils ein frisches Profil. Die JSON-Ausgabe enthält DOM-Zähler, JS-Heap nach Garbage Collection, Windows-Arbeitssatz und private Bytes pro Prozess. Die Messläufe nacheinander durchführen und für Vergleichsmessungen dieselbe Electron-Version und dieselbe Arbeitslast verwenden.

## Umgesetztes Desktop-Paket

- Suche mit Chatbereich, einzeln entfernbaren Filterchips, Treffer-Sprung per Eingabetaste und Anwendung des gewählten Kontos auf den Offline-Index.
- Der Suchindex entfernt Einträge getrennter Konten und versucht fehlgeschlagene Speicherungen beim nächsten Flush erneut.
- Schnellwechsel priorisiert kürzlich besuchte und ungelesene Chats. Einstellungsseiten lassen sich direkt öffnen.
- Benachrichtigungsprofile nutzen das vorhandene Einstellungsmodell. Raumaktionen zeigen den tatsächlich geltenden Modus einschließlich Stummschaltung und Ruhezeit.
- Whisper-Arbeitsbereich mit Deutsch, Englisch und automatischer Erkennung, Kopieren, TXT und SRT mit Zeitmarken aus der lokalen Engine. Sperren stoppt lokale Aufträge und verwirft verzögert eintreffende Transkripte.
- Der persönliche Eingang zeigt strukturierte Matrix-Erwähnungen, ungelesene Threads und vom Anrufer beendete unbeantwortete Direktanrufe. Erledigen gilt lokal. Verspätete Endsignale und begrenzte Klingeldauer sind im Anrufablauf berücksichtigt.
- Ein Lauf mit 480 Scrollzyklen über den versionierten Benchmark ergab rund 26 MiB zusätzliche private Renderer-Bytes und rund 0,66 MiB zusätzlichen JS-Heap nach Garbage Collection. Die native Ursache bleibt offen.

### Physische Anrufabnahme

Zwei Windows-Geräte auf getrennten Netzen verwenden. Ein drittes Gerät für den ersten Gruppenlauf hinzufügen und danach auf vier und acht Teilnehmer erweitern. Gerät, Windows- und Electron-Version, Netzwerk sowie Zeitpunkte von Start, Gerätewechsel und Wiederverbindung je Lauf festhalten.

1. Geräte-Test und Klingeln mit Lautsprechern, USB-Headset und Bluetooth hören. Eingangspegel ohne Mithören prüfen. Lautstärkestufen und Stummschaltung testen.
2. Zwischen Ein- und Ausgabegeräten während eines 1:1-Anrufs wechseln. Aktives USB-Gerät abziehen und erneut verbinden. Auf beiden Seiten Sprachqualität, Auswahl und Mikrofonstatus prüfen.
3. Bluetooth-Profilwechsel, Standby und vorübergehenden Netzverlust prüfen. Nach Rückkehr an beiden Geräten Sprache und Video kontrollieren.
4. Gruppenanruf mit Wiedereintritt und Bildschirmfreigabe prüfen. Wiedergabe auf allen Geräten kontrollieren. Auflegen und Sperren müssen die OS-Aufnahmeanzeige beenden.
