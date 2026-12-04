# Umsetzung Redesign (Claude-Design-Übergabe)

Stand 4. Dezember 2026, Branch `feat/redesign`. Grundlage ist die Übergabe unter [design/design_handoff_koalachat_redesign](design/design_handoff_koalachat_redesign/README.md) und das [Briefing](design-overhaul-brief-2026-12-04.md). Ein Commit je Schritt.

## Umgesetzt

| Schritt | Inhalt | Dateien |
| --- | --- | --- |
| 1 · Tokens | Palette aus der Übergabe auf die bestehenden Variablen abgebildet, neue Tokens (`--popover`, `--selected`, `--bubble-own`, `--warn-bg`, `--ok`, Schatten), Radius- und Abstandsskala, Inter lokal gebündelt (OFL, `public/licenses/inter.txt`), CSP `font-src 'self'`. | `src/style.css`, `public/fonts/inter/`, `desktop/main.cts`, `lab/web-nginx.conf` |
| 2 · Chatliste | Eine Liste mit Chips statt Ansichten, Aktivitätsfiltern und weiteren Ansichten. Eingang unter „Ungelesen“, Kontakte unter „Direkt“, Suche und Lesezeichen hinter der Lupe. | `src/workspace.ts`, `src/main.ts` |
| 3 · Gerätevertrauen | Status-Chip im Chatkopf mit Popover statt zweier Banner. „Jetzt bestätigen“ bietet direkt ein anderes eigenes Gerät (QR/SAS-Dialog) oder den Wiederherstellungsschlüssel an. Zustände: nicht bestätigt, wird bestätigt, bestätigt, Identität geändert, unbestätigte Geräte erlaubt (auch neben anderen Zuständen markiert). | `src/trust-chip.ts` |
| 4 · Verlauf | Eigene Blasen in `mb`/`mbt`, Zeit und Sendezustand in der Blase (neueste Nachricht oder Hover, „Gesendet … · Gelesen“), Ring/Haken/Doppelhaken, ausstehende oder fehlgeschlagene Sendung als eigene Blase mit „Erneut senden“, Lesemarke mit bis zu drei Avataren plus Anzahl, Schreibanzeige. | `src/timeline-item.ts`, `src/virtual-timeline.ts` |
| 5 · Composer | Formatierleiste mit bestehender Markdown-Syntax (schaltet Markdown ein, hebt Formatierung beim zweiten Klick auf), Mehr-Menü mit Symbolzeilen, Selbstlösch-Timer als Chips, Markdown als Haken, Senden als Outline-Button, Platzhalter mit Raumname. | `src/composer-format.ts` |
| 6 · Einstellungen | Vollansicht, sechs Seiten, sofortiges Speichern (300 ms nach der Änderung, beim Schließen sofort). „Sicherheit & Geräte“ zeigt Sicherheit, Geräte und Schlüsselsicherung untereinander, „Darstellung“ enthält die Profile. | `src/settings.ts` |
| 7 · KI-Leiste | 340-px-Spalte neben dem Chat mit Breitenübergang statt Überlagerung, Datenschutzzeile bleibt sichtbar. | `src/style.css` |

Beibehalten wie entschieden: IRC-Stil und die fünf Hintergründe. Im IRC-Stil steht die Zeit weiter im Kopf der Zeile.

## Abweichungen und offen

- **Sendezustände:** Der Matrix-Sendepfad zeigt ausstehende Events nicht im Verlauf. Die ausstehende oder fehlgeschlagene Sendung erscheint deshalb als eigene Blase unter dem Verlauf, gebunden an den gespeicherten Sendestatus des Entwurfs. Eine „Gelesen“-Uhrzeit gibt es nicht, weil die Lesebestätigungen nur Leser, keine Zeit liefern.
- **Personenseite:** nicht umgesetzt. Es fehlen eigene Daten für Anrufliste und Geräteverlauf einer Person; eine Seite mit Platzhaltern wäre irreführend.
- **Einstellungen im Detail:** Struktur und Sofort-Speichern sind umgesetzt. Die Inhalte der Seiten sind die bisherigen Formulare; die Kartenansicht „Erweiterungen & KI“ (Liste, Detail, Rechte-Chips) und die Option „Zeit und Haken außerhalb der Blase“ stehen aus. „Eigene Erweiterungen aus Datei“ bleibt wie vorgesehen nicht umgesetzt.
- **Rückgängig in den Einstellungen:** Ohne „Abbrechen“ wird eine Änderung durch Zurückstellen rückgängig gemacht.

## Prüfung

Siehe Abschnitt „Ergebnis“ unten; Snapshots mit `npm run ui:snapshots` unter `.local/ui-snapshots/` (neu: `trust-popover`, `composer-menu`; die Fixture enthält jetzt eigene Nachrichten mit Lesemarke).

## Ergebnis

Windows, Node 24.22.3, `npm run verify` (Typecheck, Build, Laborsuite gegen lokales Synapse):

- Lauf 1: 77 bestanden, 3 fehlgeschlagen, 1 übersprungen. Ursachen behoben: Zeit und Sendezustand standen als Text in `.message-body` (jetzt über `attr()` gezeichnet, Nachrichtentext bleibt exakt), Erweiterungsschalter, Snippets und Lautstärke-Regler stießen das Sofort-Speichern nicht an, Tests erwarteten noch das alte „Abbrechen“.
- Lauf 2: 78 bestanden, 2 fehlgeschlagen, 1 übersprungen. Behoben: Wettlauf zweier überlappender `enumerateDevices()`-Aufrufe in „Sprache & Video“ (der ältere überschrieb die Gerätewahl); danach 3 Einzelläufe grün.
- Offen und nicht durch das Redesign verursacht: `llm-collab-and-ux.spec.ts` scheitert beim Zurücklesen des QR-Bilds aus der System-Zwischenablage („In der Zwischenablage ist kein Bild.“). Derselbe Test schlägt auf `main` (ec32569) auf diesem Rechner identisch fehl; die Windows-Zwischenablage wird mit anderen Prozessen geteilt.
