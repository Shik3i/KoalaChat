# Redesign: offene Seiten nachgezogen

Stand 4. Dezember 2026, Branch `feat/redesign`. Ergänzt den [Umsetzungsbericht](redesign-implementation-2026-12-04.md), dessen offene Punkte hier umgesetzt sind. Grundlage bleibt die [Übergabe](design/design_handoff_koalachat_redesign/README.md).

## Umgesetzt

| Bereich | Inhalt | Dateien |
| --- | --- | --- |
| Erweiterungen & KI | Kartenliste mit Reitern Installiert/Offiziell/Eigene und Suche, Detail mit Symbol, Meta, Beschreibung, Rechte-Chips, „Herkunft und Prüfung“ (Quelle, Laufzeit, Größe, SHA-256 aus `extensions/catalog.json`). Whisper und OCR: Karte zeigt Installieren, Fortschrittsbalken 96 × 4 px, danach Schalter. Die bisherigen Bedienelemente (`#whisper-*`, `#ocr-*`, Textbausteine, `#settings-open-ai`) stehen unverändert im Detail. Mitgelieferte Erweiterungen erklären ihre Rechte deklarativ (`capabilities`). Reiter „Eigene“ ist nur ein Platzhalter, der Knopf ist deaktiviert. | `src/extension-cards.ts`, `src/extension-host.ts`, `src/settings.ts` |
| Darstellung | „Eigene Blase: Akzent/Neutral“ und „Zeit und Haken: In der Blase/Außerhalb“ als neue Einstellungen (`ownBubble`, `metaPlacement`), angewendet über `data-own-bubble` und `data-meta` am Wurzelelement. Außerhalb steht die Zeit neben der Blase ohne Layoutsprung. | `src/preferences.ts`, `src/style.css` |
| Sicherheit & Geräte | Karte „Dieses Gerät“ mit Chip (Nicht bestätigt, Wird bestätigt, Bestätigt) und Geräte-ID. „Jetzt bestätigen“ schließt die Einstellungen und öffnet direkt die Methoden des Vertrauens-Popovers (anderes Gerät oder Wiederherstellungsschlüssel). Die älteren Formulare der Seiten folgen jetzt denselben Abständen, Feldhöhen und Überschriften. | `src/trust-chip.ts`, `src/settings.ts` |
| Personenseite | Über den Namen in der Mitgliederliste, den Chatkopf eines Direktchats oder „Profil ansehen“. Kopf mit Brotkrume „Chats › Name“, Avatar 72, Name, Matrix-ID, Vertrauens-Chip, Aktionen Nachricht/Anruf/Video, gemeinsame Räume und Direktchat-Verläufe mit „Öffnen“, „Person ignorieren“. Rechts Warnkarte bei geänderter Identität mit „Neue Identität akzeptieren“ und die Geräte der Person mit Bestätigungsstatus. Escape oder „Chats“ führt zurück. | `src/person-page.ts`, `src/matrix.ts` (`personTrust`, `acceptIdentity`) |

## Abweichungen

- **Personenseite ohne Anrufliste und Identitätsschlüssel:** KoalaChat speichert keine Anrufe je Person. Die öffentliche Crypto-API des SDK liefert den Master-Key anderer Personen nicht. Beides fehlt deshalb, statt Platzhalter zu zeigen. Die Warnkarte nennt keinen Zeitpunkt, weil der Krypto-Store nur den Zustand meldet.
- **Anruf und Video** auf der Personenseite brauchen einen bestehenden Direktchat und sind sonst deaktiviert.
- **Einstellungsseiten** haben keinen eigenen 72-px-Seitenkopf. Die Navigation zeigt den Seitennamen, wie in Schritt 6 umgesetzt.

## Prüfung

Siehe „Ergebnis“. Neue Snapshots mit `npm run ui:snapshots`: `settings-extensions`, `settings-extensions-official`, `settings-security`, `workspace-neutral-outside`, `person` (je dunkel und hell). Angepasste Tests: OCR wählt zuerst Reiter und Karte und prüft den Kartenschalter, Textbausteine und KI-Workspace wählen ihre Karte, die Personenseite wird in `rooms-threads-spaces.spec.ts` geöffnet und mit Escape geschlossen.

## Ergebnis

Windows, Node 24.22.3, `npm run verify` (Typecheck, Build, Laborsuite gegen lokales Synapse): 80 bestanden, 0 fehlgeschlagen, 1 übersprungen.

Davor gefunden und behoben:

- **Wettlauf beim Schließen der Einstellungen** (bestand seit Schritt 6, auf dem Stand vor diesem Nachtrag 4 von 4 Läufen rot): Das `close`-Event eines Dialogs kommt eine Aufgabe später. Ein Tastenkürzel direkt nach dem Schließen sah deshalb noch die alten Einstellungen. Speichern und Anwenden laufen jetzt schon beim Klick auf Schließen und bei Escape (`cancel`), idempotent. Außerdem setzt das Speichern den Zustand sofort; `persist()` reiht die Schreibvorgänge selbst. Danach 9 von 9 Läufen der betroffenen Datei grün.
- Der JSON-Import des Katalogs braucht das Importattribut `type: "json"`, damit die Node-Specs ihn laden.
- Der in Lauf 2 des Umsetzungsberichts offene Zwischenablage-Test (`llm-collab-and-ux.spec.ts`) lief diesmal durch; er bleibt von der geteilten Windows-Zwischenablage abhängig.
