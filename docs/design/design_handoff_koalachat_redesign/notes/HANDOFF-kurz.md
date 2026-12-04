# KoalaChat Redesign · Übergabe an Claude Code

Quelle: `KoalaChat Redesign.dc.html` (nur der neueste Stand). Ältere Iterationen liegen in `Chat Aufgabe 2 und 4.dc.html`.
Repo: `shik3i/KoalaChat`. Tokens zuerst in `src/style.css` unter `:root` (beide Themes), Icons als SVG unter `public/icons/`.

## Artboards
| Id | Inhalt |
|---|---|
| 2a | Chat dunkel: KI-Leiste offen, Mehr-Menü offen, „Mara schreibt“ |
| 2b | Chat hell: Geräte-Popover offen |
| 2c, 2d | Einstellungen → Darstellung mit Live-Vorschau (dunkel, hell) |
| 2e, 2f | Einstellungen → Erweiterungen & KI (dunkel, hell) |
| 2g, 2h | Einstellungen → Benachrichtigungen mit Live-Vorschau (Banner, Taskleisten-Zähler) |
| 2i, 2j | Einstellungen → Sprache & Video (Geräte, Pegelanzeige, Anrufe) |
| 2k, 2l | Einstellungen → Sicherheit & Geräte (Gerät bestätigen, Schlüsselsicherung, Geräte, Privatsphäre) |
| 2m, 2n | Einstellungen → Konten (Konten, Konto erstellen, Cache, Diagnose) |
| 2o, 2p | Personenseite (Verifizierung, Geräte, Identitätsschlüssel, Anrufe, Direktchat-Verläufe) |

Alle Artboards sind interaktiv (Chips, Popover, Menü, KI-Leiste, Gerätebestätigung, Akkordeons, Installieren).

## Briefing-Aufgaben
- **Aufgabe 2, Informationsarchitektur:** eine Chatliste. Chips: Alle · Ungelesen · Direkt · Gruppen · Einladungen · Archiv. Nur der aktive Chip zeigt sein Label, Ungelesenes als Punkt. Suche als Symbol im Kopf. Ersetzt Ansichten, Aktivitätsfilter und „weitere Ansichten“ (`src/workspace.ts`: `.view-tabs`, `#activity-filters`, `#activity-more`).
- **Aufgabe 4, Gerätevertrauen:** ein Status-Chip im Chatkopf statt der Banner `#device-trust-notice` und `#unverified-mode-warning`. Popover mit „Jetzt bestätigen“ startet direkt den Ablauf (`src/device-verification.ts`). Zustände: nicht bestätigt (Amber) → wird bestätigt → bestätigt (Grün).

## Verhalten (Chat)
- Seitenleiste: Logo `public/brand/icon.png`, Suche, Neue Unterhaltung (Plus), Chips, Liste, Fuß mit Konto, Befehlspalette (Strg+P), Einstellungen.
- Nachrichten: Uhrzeit und Haken **in** der Blase. Zeit nur bei der neuesten Nachricht oder Hover. Hover bei eigenen Nachrichten: „Gesendet … · Gelesen …“. Option „Außerhalb“ unter Darstellung (`ds.meta`).
- Sendezustände: sendet (Ring) → gesendet (1 Haken) → gelesen (2 Haken, Akzent). Entspricht `data-send` aus Audit D3.
- Lesemarke: Avatar der Person unter der zuletzt gelesenen eigenen Nachricht (wie Matrix).
- Composer: Formatierleiste (Fett, Kursiv, Durchgestrichen, Spoiler, Code, Codeblock, Liste, Zitat, Link), Anhang, Sprachnachricht, Emoji, Mehr-Menü (Umfrage, Checkliste `/todo`, KI-Entwurf verbessern, Senden planen, Selbstlöschend Aus/1 Min./1 Std./24 Std., Markdown, Vorschau), Senden (Strg+Enter). Kein Plus-Symbol (doppelt zur Büroklammer).
- KI-Leiste rechts (340 px), per Sparkle-Button im Chatkopf. Profil, Kontext (Letzte 20, Zeichenzahl), Antwort bleibt privat bis „In Entwurf“ oder „Senden“. Quelle: `src/assistant-panel.ts`.

## Einstellungen
Sechs Seiten: Darstellung · Benachrichtigungen · Sprache & Video · Sicherheit & Geräte · Konten · Erweiterungen & KI. Änderungen gelten sofort, kein „Übernehmen“. Ausgearbeitet: Darstellung, Erweiterungen & KI.
- **Darstellung:** Theme, Akzent (5), Chat-Stil (Sprechblasen, Kompakt, Einzeilig), Blasenfarbe, Zeit und Haken, Rundung 0–24, Ecken (Rund, Sprechblase, Eckig), Abstand, Innenabstand, Schrift (Inter, System, Serif, Mono), Größe 13–18, Hintergrund (Keiner, Aurora, Dots, Grid, Mesh, Warm), Zurücksetzen, Theme import/export. Live-Vorschau mit Text, Bild, Sprachnachricht + Whisper-Transkription, Zitat, Datei, Codeblock, Umfrage, Reaktionen, Lesemarke.
- **Erweiterungen & KI:** Reiter Installiert, Offiziell, Eigene. Liste mit Schaltern, Detail mit Rechten, Herkunft, Prüfsumme. Daten aus `extensions/catalog.json`: Whisper 1.1.0, OCR 1.0.0, dazu QR-Codes, Textbausteine, KI-Assistent. „Eigene aus Datei“ ist nur Hinweis, weil Fremd-Code laut Roadmap erst nach abgenommener Rechtegrenze erlaubt wird.

## Design-Tokens (Artboard-Variablen)
Dunkel: bg `#161826`, pn `#1d1f2e`, tx `#e9e9ed`, mu `#b2b6ca`, ln `#3f424d`, ac `#9184d9`, act `#b5abfc`, sel `#2b2741`, warn `#e8b95f` auf `#2e2718`, ok `#7fcf9f` auf `#16301f`, Popover `#232532`, eigene Blase `#423a6a`.
Hell: bg `#f3f5fe`, pn `#e4e7f5`, tx `#292b31`, mu `#4b4f5e`, ln `#b2b6ca`, ac `#5d5294`, act `#423a6a`, sel `#d2cefd`, warn `#7a4a00` auf `#fbefd5`, ok `#1f6b44` auf `#dff3e6`, eigene Blase `#5d5294`.
Gemessene Kontraste (Text auf Fläche): alle ≥ 6:1. Radien 4/8/12/14, Abstände aus 4-px-Schritten. Schrift Inter.

## Randbedingungen
- Zielflächen ≥ 24 px. Alle festen Höhen sind `min-height`, damit Schriftgröße und Skalierung nichts abschneiden. Texte brechen um (`overflow-wrap`).
- Fokusring 2 px Akzent, `:focus-visible`.
- Texte deutsch, „du“.
- Icons: Phosphor im Entwurf. Für den Code stattdessen 24-px-Striche aus `public/icons/` oder `workspace.ts`-Inline-Icons.

## Bewegung
Vollständige Tabelle steht unten in `KoalaChat Redesign.dc.html`. Kurzfassung:
| Element | Ablauf | Dauer · Easing |
|---|---|---|
| Sendehaken | Ring dreht → Haken dreht/skaliert 0,3→1 | 0,45 s · cubic-bezier(.34,1.56,.64,1) |
| Lesehaken | zweiter Haken löst sich, +6 px | 0,45 s, 0,12 s Versatz |
| Zeit/Haken | max-width 0→260 px, Padding, Opacity | 0,35 s · ease |
| Lesemarke | Höhe 0→22 px, Avatar Scale .4→1 | 0,3 / 0,4 s |
| Neue Nachricht | +10 px von unten | 0,3 s · ease-out |
| Popover, Menü | 6 px, Scale .97→1, rückwärts beim Schließen | 0,18 s |
| KI-Leiste | width 0↔340 px, Inhalt fix 340 px | 0,3 s |
| Chips | Label max-width 0→90 px, Punkt-Pop | 0,3 s / 0,35 s |
| Chatliste | Filterwechsel gestaffelt (25 ms), Zeile färbt ein | 0,3 s |
| Gerätestatus | Schild pulsiert (2,4 s), Wechsel Schild→Haken, Chip grün | 0,3–0,45 s |
| „schreibt“ | drei Punkte versetzt 0,15 s | 1,2 s |
| Akkordeon | Pfeil 180°, Inhalt blendet ein | 0,25 / 0,2 s |
| Installieren | Balken 1,6 s, Schalterknopf 0,15 s | ease-in-out |
| Buttons | Hover-Tönung, Drücken Scale .96 | 0,15–0,2 s |
| Fehlgeschlagen | Rahmen und Farbe wechseln, Erneut senden | 0,3 s |
| Pegelanzeige | 12 Balken versetzt 0,07 s | 1 s |

Nur `opacity`, `transform` und gezielte Größenübergänge. Alles entfällt bei `prefers-reduced-motion` und App-Schalter „Bewegung reduzieren“. Als Tokens `--dur-fast/med/slow`, `--ease-out/snappy/spring` aus `src/style.css` verwenden.

## Sendezustand „fehlgeschlagen“
In 2a über „Fehler simulieren“. Blase mit roter Umrandung, Warnsymbol, „Nicht gesendet“ und Inline-Button „Erneut senden“ (24 px). Wiederholen startet Ring → Haken → gelesen.

## Offene Punkte
- Gruppenchat-Lesemarken (mehrere Avatare).
- Das Artboard der Einstellungsseiten ist 900 px hoch, lange Seiten (Sicherheit) scrollen.
- Der Entwurf ist statisch gemockt: Filter in der Chatliste prüft nur Beispieldaten.
