# KoalaChat-Implementierungsplan

Ausgangspunkt ist der Desktop-Audit von `b1e8192` vom 29. November 2026. Reihenfolge nach Datenschutz, Alltagsnutzen und technischen Abhängigkeiten. Desktop wird zuerst abgenommen. Web und Android folgen als eigene Auslieferungen.

## Arbeitsablauf für jede Phase

1. Die Abnahmetests zusammen mit der Änderung anlegen. Automatisierbare Fälle laufen im lokalen Synapse-Labor mit frischen Konten. Pure Logik zusätzlich gezielt testen.
2. `npm run verify` lokal ausführen. Ab Phase 07 läuft der reproduzierbare Performance-Test bei betroffenen Änderungen zusätzlich. Plattformtests laufen lokal auf dem jeweiligen Zielsystem.
3. Fehler beheben und die betroffenen Prüfungen wiederholen. Ergebnisse, Plattform und verbleibende Abnahmen im Plan festhalten.
4. Die geprüfte Phase einzeln committen. Der lokale Pre-Push-Hook prüft den sauberen Commit. GitHub Actions bleibt deaktiviert.
5. Selbstständig mit der nächsten unabhängigen Phase fortfahren. Benötigte externe Konten, Signierschlüssel und manuelle Gegenstellenabnahmen separat kennzeichnen. Ein ausstehender externer Test ersetzt keinen lokalen Nachweis.

## Desktop-Grundlagen

| Phase | Umsetzung | Neue automatische Prüfung |
| --- | --- | --- |
| 01 · Aktivität in Direktchats | Ungelesene Hinweise und aktuelle Aktivität aus mehreren Matrix-Räumen in einem Kontakteintrag anzeigen. Beim Öffnen des Eintrags den bisherigen Hauptchat verwenden. Betroffene Verläufe in der Raumauswahl kennzeichnen. | Zwei Räume einer Matrix-ID, Aktivität im Nebenraum, Hauptchat bleibt Standardziel, Nebenraum über Ungelesen erreichbar. |
| 02 · Grenzen von Direktchats | In einem Direktchat kontrolliert nur dieselbe Person erneut einladen. Für weitere Personen eigene Gruppenerstellung anbieten. Bei extern geänderter Mitgliedschaft die tatsächliche Raumart sichtbar machen. Gleichzeitige Erstanlage auf zwei Geräten und stille Doppelungen prüfen. | Dritteinladung wird vor dem Senden abgefangen, Wieder-Einladung und Gruppenworkflow funktionieren. Extern veränderte Mitgliederliste und parallele Erstanlage verlieren keine Verläufe. |
| 03 · Sitzungslebenszyklus | Lokale Sitzung zuverlässig schließen, Server-Logout und Wiederanmeldung nach Ablauf, sichere Reparaturoption bei unlesbaren Sitzungsdaten, Entwürfe nach Entscheidung behalten oder entfernen. | Ungültiger Token, Logout, Neustart und Wiederanmeldung. Datenisolation und Fehler beim lokalen Speichern. |
| 04 · Kryptofehler | Unbekannten Raumzustand, fehlende Schlüssel, abgelehnte Verschlüsselung und defekte Medien gezielt testen. Fehlermeldungen mit konkreten Wiederherstellungsaktionen ergänzen. | Transport erfasst jeden Upload und jedes Nachrichten-Event. Kein Klartext bei den erzwungenen Fehlern. Entwurf, Warteschlange und Wiederholung bleiben erhalten. |
| 05 · Geräte und Verifikation | Matrix-Sitzungen anzeigen und benennen, Sitzungen widerrufen, Cross-Signing und SAS/QR über das SDK, Vertrauen und Entschlüsselung getrennt anzeigen. | Zwei lokale Geräte testen Bestätigung, Abbruch, Zeitablauf und Widerruf. Element-Gegenstelle praktisch abnehmen. |
| 06 · Schlüsselsicherung und Element | Secret Storage und Schlüsselbackup einrichten, Status anzeigen, Wiederherstellen auf frischem Gerät. Text, Relationen und Medien mit Element austauschen. | Neues Profil stellt alte Texte und Medien aus dem Backup wieder her. Falscher Recovery-Key und teilweises Backup bleiben unterscheidbar. Element-Abnahme separat protokollieren. |
| 07 · Messbasis und Teststruktur | Lokale Suite nach Domänen aufteilen. Reproduzierbare Räume, Nachrichten und Medien für Kaltstart, Warmstart, Suche, Scrollen, RAM und Netzwerkprofil. Messberichte und Ausgangsbudgets versionieren. | Zwei Läufe auf demselben Datensatz liefern vergleichbare Mediane und p95. Testfälle sind einzeln ausführbar. |

## Desktop-Alltag

| Phase | Umsetzung | Neue automatische Prüfung |
| --- | --- | --- |
| 08 · Benachrichtigungen | Globale und Matrix-Raumregeln, Stumm, Erwähnungen, Badges, Ruhezeiten, Vorschau, Töne, Einladung und Sprung zum Event. | Sync mit aktiver und minimierter App, Ruhezeit, Datenschutz und Benachrichtigungsaktion. |
| 09 · Einstellungen und Bedienung | Konto, Datenschutz, Ton, Medien, Speicher und Tastatur strukturieren. Theme-, Layout- und Tonprofile kombinieren. Seitenleisten, Schrift, Kontrast, Animationen und Dichte separat steuern. | Profilmigration, Import, Vorschau, Rücksetzen und Neustart. Fokusfolge, Tastatur, große Schrift, reduzierte Bewegung und Kontrast prüfen. |
| 10 · Timeline und Navigation | Inkrementelles Rendering, Virtualisierung, Scroll-Anker, Datumsgruppen, Ungelesen-Trenner, automatisches Nachladen, Sprung zum Ende, Zitat, Datum und Permalink. | Scroll-Anker bleibt bei Paginierung und neuer Nachricht erhalten. Veraltete oder fehlende Event-Ziele haben einen verständlichen Zustand. |
| 11 · Verschlüsselte Verlaufssuche | Lokaler verschlüsselter Index, Fortschritt und Abdeckung, Raum-, Autor-, Datums- und Medientypfilter, Trefferseiten, Offline-Suche und Indexbereinigung. | Alter Text ist nach Neustart auffindbar. Bearbeitung, Redaction, fehlende Schlüssel und Abmeldung aktualisieren oder bereinigen den Index. Suchanfragen bleiben lokal. |
| 12 · Seitenleiste und Kontakte | Pins, Archiv, Ordner, Suche und schneller Raumwechsel. Profil und Avatar bearbeiten, Kontaktanfragen, gemeinsame Räume, Blockieren und Melden. Verschlüsselter Selbstchat. | Zwei gleichnamige Kontakte werden über ihre Matrix-ID getrennt. Ordner, Archiv und Pins bleiben erhalten. Kontaktanfrage, Blockierung und Selbstchat funktionieren. |
| 13 · Nachrichtenaktionen | Erwähnungen, Pins, private Lesezeichen, Kopieren, Mehrfachauswahl, Weiterleitung und Umfragen. Reaktionen nach Prüfung der sichtbaren Matrix-Metadaten. | Nachrichtenaktionen über zwei Geräte, Berechtigungsfehler, Änderungen und Löschungen. Reaktionen separat auf Drahtformat und Element-Interoperabilität prüfen. |
| 14 · Threads | Thread-Panel, eigene Leseposition und Ungelesen-Anzeige, Antworten und Paginierung. | Verschlüsselte Thread-Antworten nach Neustart, Thread- und Raumverlauf bleiben korrekt, Gegenstelle verarbeitet Relationen. |
| 15 · Raumverwaltung und Spaces | Mitglieder, Rollen, Power Levels, Gruppenprofil, Einladungs- und Beitrittsregeln, Moderation, Alias, Verzeichnis und Space-Hierarchie. | Admin und normaler Teilnehmer haben unterschiedliche Aktionen. Kick, Ban, Unban, Meldung, Space-Navigation und Raumbeitritt. |
| 16 · Composer und Offline-Versand | Drag-and-drop, Zwischenablage, Emoji-Auswahl, Erwähnungsvorschläge, Dateibeschriftung, Sendetaste, Offline-Textwarteschlange und planbarer Versand. | Netzwechsel und Neustart mit wartender Nachricht, Wiederholung ohne Duplikat und Abbruch vor Versand. Dateibeschriftung bleibt verschlüsselt. |
| 17 · Medienbibliothek | Geteilte Bilder, Links, Dateien und Audio, Inline-Vorschauen, Zoom, Player, Cache und Speicherübersicht. Größenlimits aus lokalen und Servergrenzen ableiten. Transfers abbrechen und Speicherverbrauch messen. | Größengrenzen, Abbruch, Wiederaufnahme, Vorschaufehler, echte Bytegleichheit, Cache-Budget, alter und neuer Medienpfad. |
| 18 · Sprachnachrichten | Aufnehmen, pausieren, vorhören, verschlüsseln, abspielen und Fortschritt merken. Betriebssystem-Berechtigungen mit verständlichem Zustand. | Aufnahme verweigert, pausiert und erfolgreich gesendet. Lokaler Empfänger spielt korrekt ab, kein Klartextupload. |
| 19 · Erweiterte Nachrichten und Integration | Sticker/GIFs, Standort, zeitbegrenzte oder einmal sichtbare Inhalte mit dokumentierten Grenzen. Foren, Ankündigungen, Bots, Bridges, Widgets und Stories jeweils gegen das Matrix-Modell prüfen und interoperabel abnehmen. | Tests je Teilfunktion für Sichtbarkeit, Berechtigung und Gegenstelle. Abweichungen vom Verhalten der Referenzprodukte ausdrücklich dokumentieren. |
| 20 · Audio und Video | MatrixRTC-Labor, direkte und Gruppenanrufe, Klingeln, verpasster Anruf, Gerätewahl, Bildschirmfreigabe, Netzwechsel und Berechtigungen. | Lokaler Mehrteilnehmeranruf mit Audio und Video, Wiederverbindung, Ablehnen und Abbruch. Element-Gegenstelle separat abnehmen. |

## Freigabe und Plattformen

| Phase | Umsetzung | Neue automatische Prüfung |
| --- | --- | --- |
| 21 · Matrix-Zugang und Föderation | Servererkennung via `/.well-known`, Fähigkeiten, MAS/OIDC, Kontowechsel, zweite Synapse-Instanz und externe Gegenstelle. | Lokaler Redirect- und OIDC-Test, Sitzungswechsel ohne Vermischung, verschlüsselter Text und Medien über Homeserver-Grenze. Externe Testkonten separat abnehmen. |
| 22 · Desktop-Release | Installer, signierte Updates, Fensterzustand, Tray und Startverhalten, Diagnosedaten, Abhängigkeitsprüfung, Lizenzentscheidung und Meldeweg. | Installation und Upgrade ohne Verlust von Schlüsseln und Entwürfen, Update-Signatur, Installations- und Starttests pro Zielsystem. |
| 23 · Web | Docker-Image, sicherer Browserkontext, CORS, Browser-Speicher, Mehrtab-Schreibschutz, Neustart, OIDC und Browserbenachrichtigungen. | Zwei Tabs, Reload und Netzwechsel, Login, verschlüsselte Nachrichten, Medien und Recovery im Browser. |
| 24 · Android | APK, Plattform-Speicher, Share-Sheet, Push, Hintergrund-Sync, Berechtigungen, Gesten, Signierung und Update. | APK-Installation, Login, Chat, Medien, Offline- und Hintergrundwechsel, bei gesperrtem Gerät keine unerwünschte Vorschau. Abnahme auf echten Geräten. |

Ein grüner lokaler Lauf und der daraus entstandene Commit werden je Phase nachgetragen. Geräteabhängige oder externe Nachweise bleiben bis zur tatsächlichen Ausführung offen.

| Phase | Nachweis |
| --- | --- |
| 01 | Windows, `npm run verify`, 2 Tests bestanden. Der Desktop-Test prüft den gemeinsamen Ungelesen-Hinweis, das unveränderte Standardziel und den Sprung zum manuell markierten Nebenverlauf. Commit `Surface unread activity across direct chat histories`. |
| 02 | Windows, `npm run verify`, 2 Tests bestanden. Getrennte Gruppenerstellung, erneute Einladung und extern erweiterte Mitgliedschaft geprüft. Zwei zeitgleiche Erstanlagen können auf Matrix zwei Räume erzeugen. Beide bleiben über den Kontakteintrag und die Einladungen erreichbar. Commit `Separate direct chat membership from group invitations`. |
| 03 | Windows, `npm run verify`, 2 Tests bestanden. Server-Logout, Sitzung nach Widerruf, Rücksetzen eines unlesbaren Datensatzes sowie Behalten und Löschen von Textentwürfen geprüft. Eine Anmeldung mit einem anderen Konto auf demselben lokalen Profil erhält keine fremden Entwürfe. Commit `Handle session expiry and account-scoped draft recovery`. |
| 04 · Teilnachweis | Windows, `npm run verify`, 5 Tests bestanden. Unbekannter Algorithmus blockiert Senden und Anhänge bei erhaltenem Entwurf. Manipulierter Vorschauinhalt scheitert an der Integritätsprüfung. Erzwungene Medienverschlüsselungsfehler erreichen den Uploader nicht, der Matrix-Sendeschutz verwirft Klartext und ungültige Megolm-Inhalte. Separater SDK-Nachrichtenverschlüsselungsfehler und Wiederherstellungsaktionen bei fehlenden Schlüsseln bleiben offen. Commit `Reject invalid encrypted sends and cover crypto failures`. |
| 05 · Teilnachweis | Windows, `npm run verify`, 5 Tests bestanden. Die Liste identifiziert das aktuelle Gerät. Ein auf Alice 1 geänderter Gerätename erscheint auf Alice 2. Sitzungswiderruf und SAS/QR-Verifizierung stehen noch aus. Commit `List and rename Matrix devices in settings`. |
| 05 · Sitzungswiderruf | Windows, `npm run verify`, 5 Tests bestanden. Abbruch und falsches Passwort erhalten beide Sitzungen. Nach erfolgreicher Server-Bestätigung verliert nur das gewählte Gerät die Anmeldung. Commit `Revoke other Matrix device sessions`. |
| 05 · SAS | Windows, `npm run verify`, 5 Tests bestanden. Beide Geräte zeigen dieselben sieben Symbole. Eine abgelehnte Übereinstimmung beendet die Verifikation auf beiden Geräten. Gegenseitige Bestätigung ändert den Gerätevertrauensstatus. Automatischer Ablauf, Cross-Signing, QR und die Element-Gegenstelle stehen noch aus. Commit `Verify Matrix devices using SAS comparison`. |
| 05 · Cross-Signing | Windows, `npm run verify`, 5 Tests bestanden. Synapse veröffentlicht die Kontoidentität. Ein zweites Gerät erkennt vorhandene Schlüssel und bietet kein Ersetzen an. Nach SAS erhält dieses Gerät die serverseitig geprüfte Signatur des Kontos. Der öffentliche Hauptschlüssel bleibt gleich. Commit `Establish and preserve Matrix cross-signing identity`. |
