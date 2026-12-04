# Handoff: KoalaChat Desktop-Redesign

## Overview
Überarbeitung der KoalaChat-Desktop-Oberfläche (Repo `shik3i/KoalaChat`, Branch `main`) nach dem Briefing `docs/design-overhaul-brief-2026-12-04.md` und dem Audit `docs/product-design-audit-2026-12-04.md`.
Umgesetzt sind die Briefing-Aufgaben 2 (Informationsarchitektur) und 4 (Gerätevertrauen), dazu Sendezustände (Aufgabe 3), Zeitstempel und Dichte (5), Nachrichtenaktionen im Composer, Einstellungen (7) und eine Erweiterungsoberfläche. Texte deutsch, „du“.

## About the Design Files
Die Dateien in diesem Paket sind **Design-Referenzen in HTML**: Prototypen, die Aussehen und Verhalten zeigen. Sie sind kein Produktionscode zum Kopieren. Aufgabe ist, die Entwürfe **in der bestehenden Umgebung von KoalaChat** nachzubauen (TypeScript, Vanilla-DOM-Rendering in `src/workspace.ts` / `src/main.ts`, Stile in `src/style.css`, Icons als SVG, Texte in `locales/de.json` und `en.json`) und deren Muster zu nutzen.
Die Prototypen laden Phosphor-Icons (CDN) und das Nocturne-Design-System. Beides ist **nur Entwurfswerkzeug**. In der App gelten die vorhandenen 24-px-Strich-Icons (`public/icons/`, Inline-Icons in `workspace.ts`) und die Tokens aus `src/style.css`.

## Fidelity
**High-fidelity.** Finale Farben, Abstände, Schriftgrößen, Zustände und Bewegungen. Nachbauen so nah wie möglich, aber mit den vorhandenen Tokens. Wo ein Entwurfswert einem vorhandenen Token entspricht, das Token nehmen.

## So betrachtest du die Entwürfe
- `KoalaChat Redesign (standalone).html`: eine Datei, offline lauffähig, im Browser öffnen. Alles ist klickbar.
- `KoalaChat Redesign.dc.html`: Quelle (Design Component), braucht `support.js` und die mitgelieferten Ordner `_ds/` und `public/`.
- Die Seite ist ein Canvas mit Artboards (je 1440 × 900 px) und unten einer Bewegungs-Tabelle.

| Artboard | Inhalt |
|---|---|
| 2a | Chat dunkel: KI-Leiste offen, Mehr-Menü offen, „Mara schreibt“. Buttons „Neue Nachricht simulieren“ und „Fehler simulieren“ |
| 2b | Chat hell: Geräte-Popover offen |
| 2c / 2d | Einstellungen → Darstellung mit Live-Vorschau (dunkel / hell) |
| 2e / 2f | Einstellungen → Erweiterungen & KI |
| 2g / 2h | Einstellungen → Benachrichtigungen mit Live-Vorschau |
| 2i / 2j | Einstellungen → Sprache & Video |
| 2k / 2l | Einstellungen → Sicherheit & Geräte |
| 2m / 2n | Einstellungen → Konten |
| 2o / 2p | Personenseite |

## Screens / Views

### 1. Chat-Arbeitsbereich (2a, 2b), 1440 × 900
Layout: horizontal. Seitenleiste 360 px | Hauptbereich flex 1. Im Hauptbereich: Kopf 64 px, darunter Verlaufsbereich und optional KI-Leiste 340 px rechts.

**Seitenleiste** (Hintergrund `pn`, rechts 1 px `ln`)
- Kopf: Padding 16/16/8/20. Logo `public/brand/icon.png` 28 × 28, Radius 8. Titel „Chats“ 20 px, Gewicht 500. Rechts Suchsymbol-Button 32 × 32 (`mu`) und „Neue Unterhaltung“ 32 × 32 mit 1 px Akzentrand und Plus-Symbol. Ersetzt das Stift-Symbol.
- **Chip-Zeile** (ersetzt Ansichten + Aktivitätsfilter + weitere Ansichten): Padding 8/16/12, Abstand 4 px, eine Zeile. Sechs Chips: Alle · Ungelesen · Direkt · Gruppen · Einladungen · Archiv. Chip 32 px hoch, mindestens 32 px breit, Radius 16. Inaktiv: nur Symbol (16 px), Farbe `mu`, transparent. Aktiv: Symbol + Label, Padding 0/12/0/10, Rand `ac`, Hintergrund `sel`, Text `act`, 13 px/500. Ungelesen und Einladungen zeigen bei Inhalt einen 8-px-Punkt (`ac`) oben rechts mit 2-px-Ring in `pn`. Symbole: chats-circle, chat-circle-dots, user, users-three, envelope-simple, archive. Tooltip/`aria-label` mit dem Namen.
- Chatliste: Padding 0/8, Abstand 2. Zeile mindestens 56 px, Padding 8/12, Radius 8. Avatar 36 px (Initialen 13 px/500, Hintergrund `av`, Text `act`). Name 14/500, Vorschau 13 px `mu` einzeilig mit Ellipsis. Rechts Zeit 12 px `mu` und Ungelesen-Zähler (min 18 px, Radius 9, `ac` auf `onac`, 11 px/600). Aktive Zeile Hintergrund `sel`. Kleines Typ-Symbol (13 px) neben dem Namen für Gruppe/Direkt/Einladung.
- Filter: Ungelesen = Zähler > 0, Direkt, Gruppen, Einladungen nach Typ. Archiv leer zeigt Leerzustand (Archiv-Symbol 28 px, „Hier ist nichts abgelegt.“).
- Fuß: Border oben, Padding 10/12/10/16. Avatar 32, Name „Timo“ 14/500, darunter „Synchronisiert“ 12 px `mu`. Rechts Befehlspalette (Strg+P) und Einstellungen (Zahnrad, Strg+,), je 32 × 32.

**Chatkopf** (Höhe 64, Padding 0/24, Border unten): Avatar 36, Name 16/500, Zeile darunter 13 px `mu` mit Schloss-Symbol „Verschlüsselt · online“. Rechts: **Status-Chip Gerätevertrauen**, Anruf, KI-Assistent (Sparkle, 32 × 32, aktiv mit `sel`-Hintergrund und `ac`-Rand), Mehr.
- **Status-Chip** (ersetzt die Banner `#device-trust-notice`, `#unverified-mode-warning`): Höhe 28, Radius 14, Padding 0/10/0/8, 13 px/500, Schild-Symbol 16 px + Text + Pfeil 12 px. Nicht bestätigt: Rand/Text `wn`, Hintergrund `wnbg`, Text „Gerät nicht bestätigt“. Während Bestätigung „Wird bestätigt …“. Bestätigt: `ok`/`okbg`, Text „Gerät bestätigt“, Schild-Haken-Symbol. Klick öffnet das Popover.
- **Popover Gerätevertrauen**: 340 px breit, rechts 96 px, oben 60 px, Padding 16, Radius 12, Hintergrund `pp`, Rand `ln2` + Schatten `0 16px 40px shd`. Titel „Dieses Gerät ist noch nicht bestätigt“ 15/500, Text „Bestätige es, damit du ältere verschlüsselte Nachrichten lesen kannst.“ 13 px `mu`. Buttons: „Jetzt bestätigen“ (outline `ac`, min 32 px, Radius 8, startet **direkt** QR/SAS bzw. Recovery-Key-Ablauf aus `src/device-verification.ts`) und „Später erinnern“ (ghost, `mu`). Beim Klick: Ring im Button, Chip wechselt auf grün, Popover schließt.

**Verlauf**: Padding 20/24/0. Datumstrenner „Heute“ 12 px `mu`. Nachrichten gruppiert nach Absender, Abstand 6 px, 8 px Abstand vor einer neuen Gruppe.
- **Blase**: max. 520 px, Radius 12, Padding 10/14. Fremde: Hintergrund `pn`, Rand 1 px `ln`, Text `tx`. Eigene: Hintergrund `mb` (dunkel `#423a6a`, hell `#5d5294`), Text `mbt` `#f5f4ff`.
- **Zeit und Haken liegen in der Blase**, rechts unten, in der Textzeile (Flex, `align-items:flex-end`). Zeit 12 px. Sichtbar nur bei der **neuesten** Nachricht des Chats oder beim Hover. Sonst ausgeblendet (max-width → 0, kein Layoutsprung). Hover bei eigenen Nachrichten: „Gesendet 09:44 · Gelesen 09:47“. Option „Außerhalb der Blase“ in Einstellungen → Darstellung.
- **Sendezustände** (Box 21 × 16 mit drei übereinanderliegenden Symbolen, 15 px): Sendet = rotierender Ring. Gesendet = 1 Haken. Gelesen = 2 Haken, der zweite löst sich vom ersten und gleitet 6 px nach rechts, Farbe `mbt`. Fehlgeschlagen = rote Umrandung (`er`), Warnsymbol, „Nicht gesendet“ und Inline-Button „Erneut senden“ (min 24 px, Rand `er`).
- **Lesemarke** (wie Matrix): unter der zuletzt gelesenen eigenen Nachricht ein Avatar 18 px („MK“, 9 px/600, `av`/`act`), rechtsbündig. Beim Weiterlesen wandert er (alte Stelle schrumpft, neue wächst).
- „Mara schreibt“: Zeile über dem Composer, 12 px `mu`, drei 5-px-Punkte hüpfen.

**Composer**: Padding 0/24/20. Box Radius 12, Rand `ln`, Hintergrund `bg`.
- Formatierleiste (Padding 6/8/0, Buttons 32 × 32, Radius 6, `mu`): Fett (Strg+B), Kursiv (Strg+I), Durchgestrichen, Spoiler (`||text||`), Trenner, Code, Codeblock, Liste, Zitat, Link. Basis: vorhandenes Markdown (`src/format.ts`).
- Eingabe mit Platzhalter „Nachricht an Mara Köhler …“ und Hinweis „(/ für Befehle, @ für Erwähnungen)“. Mindesthöhe 44.
- Untere Leiste: Büroklammer (Datei), Mikrofon (Sprachnachricht), Emoji, **„⋯ Mehr Optionen“** (drei Punkte, kein Plus, weil doppelt zur Büroklammer), rechts „Senden“ (outline, min 32 px, Papierflieger, Strg+Enter).
- **Mehr-Menü** (Popover über dem Composer, min 300 px, bis 400 px, Padding 6, Radius 12, Zeilen min 36 px): Umfrage erstellen, Checkliste (`/todo`), KI: Entwurf verbessern, Senden planen, Selbstlöschend (klappt auf: Chips Aus / 1 Min. / 1 Std. / 24 Std., umbrechend), Trenner, Markdown (Haken), Vorschau. Entspricht `#composer-options` in `workspace.ts`.

**KI-Leiste** (340 px, Hintergrund `pn`, links 1 px `ln`, per Sparkle-Button ein-/ausblendbar): Kopf 52 px „KI-Assistent“ + Schließen. Darunter Profil-Auswahl („Ollama“ mit Tag „lokal“), Kontext-Auswahl („Letzte 20 Nachrichten“), Datenschutzzeile „Geht an deinen eigenen Rechner. Gesendet werden 20 Nachrichten, rund 1.240 Zeichen.“ Antwortkarte (Rand `ln`, Radius 12) mit Hinweis „Nur für dich sichtbar, bis du sie übernimmst.“ und Buttons „In Entwurf“ / „Senden“. Eingabe „Frage stellen …“ + Senden, eingeklappt „Weitere Optionen“. Quelle: `src/assistant-panel.ts`. Die Datenschutzangaben dürfen nicht hinter Menüs verschwinden.

### 2. Einstellungen (2c bis 2n)
Layout: Navigation 280 px (Hintergrund `pn`, Padding 16/12) | Inhalt flex 1. Navigation: Pfeil zurück + „Einstellungen“ 20 px, Suchfeld 36 px, sechs Einträge je 36 px (Radius 8, aktiv `sel`/`act`): Darstellung (palette), Benachrichtigungen (bell), Sprache & Video (microphone), Sicherheit & Geräte (shield-check), Konten (users), Erweiterungen & KI (puzzle-piece). Fußnote „Änderungen gelten sofort. Kein „Übernehmen“.“ Seitenkopf 72 px, Titel 24 px.

**Darstellung**: links Steuerung (520 px) in einklappbaren Gruppen (Kopf 40 px, Pfeil dreht 180°), rechts Live-Vorschau.
- Design: Theme (Dunkel/Hell), Akzent (Blurple `#9184d9`/`#5d5294`, Blau `#7aa2e8`/`#2f5f9e`, Grün `#6fbf9a`/`#2a6f50`, Rosa `#d98aa8`/`#9a3f64`, Amber `#d9a85a`/`#7a4a00`).
- Chat-Stil: Sprechblasen, Kompakt (Avatar + Name + Text), Einzeilig (`[Zeit] <name> text`). Eigene Blase: Akzent/Neutral. Zeit und Haken: In der Blase/Außerhalb.
- Blasen und Abstände: Rundung 0–24 px, Ecken (Rund, Sprechblase mit 4-px-Ecke zur Absenderseite, Eckig), Abstand 2–20 px, Innenabstand 6–18 px.
- Schrift: Inter, System, Serif (Georgia), Mono; Größe 13–18 px. Hintergrund: Keiner, Aurora, Dots, Grid, Mesh, Warm (CSS-Verläufe aus der Akzentfarbe).
- Kopfzeile: Theme importieren, Exportieren, Zurücksetzen.
- Vorschau zeigt: längeren Text mit Fett, Inline-Code, @Erwähnung, Link, Spoiler; Bild (Platzhalter), Sprachnachricht mit Wellenform, Tempo-Chip und Whisper-Transkription („lokal“), Antwortzitat, Datei, Codeblock, Umfrage mit Balken, Reaktionen, Lesemarke, Composer. Scrollt.
- Hinweis aus dem Audit: Der IRC-Stil und fünf Hintergründe stehen auf der Streichliste (Audit, Abschnitt 5). Mit dem Maintainer klären, ob sie bleiben.

**Erweiterungen & KI**: links Liste (560 px) mit Reitern Installiert / Offiziell / Eigene, Suchfeld, Karten (Symbol 36, Name, Tag „Offiziell“/„Mitgeliefert“, Kurztext, Schalter 40 × 24 oder „Installieren“). Rechts Detail: Symbol 48, Name, Meta, Beschreibung, **Rechte** als Chips (z. B. „Kein Netzwerk“, „Kein Senden“, „Keine Schlüssel“), **Herkunft und Prüfung** (Quelle, Größe, SHA-256), Aktion. Inhalte aus `extensions/catalog.json`: Whisper 1.1.0 (Windows x64, Laufzeit 8,5 MiB + Modell 56,9 MiB), OCR 1.0.0 (deu 1,5 MiB, eng 3,9 MiB). Dazu mitgeliefert: QR-Codes, Textbausteine, KI-Assistent. Installieren: Fortschrittsbalken 96 × 4 px, dann Schalter. Reiter „Eigene“: nur Hinweis „Eigene Erweiterung aus Datei laden“ (Datei wählen). Fremd-Code ist laut Roadmap erst nach abgenommener Rechtegrenze erlaubt, das ist **nicht zu implementieren**, nur als Platzhalter gestaltet.

**Benachrichtigungen**: Profil (Alle, Erwähnungen, Fokus, Ruhe), Ton an/aus und Ton (Sanft/Klar), Nachrichtenvorschau im Banner, Zähler am Taskleistensymbol, Ruhezeiten (22:00 bis 07:00), Regeln pro Chat. Rechts Live-Vorschau: Banner (380 px) und Symbol mit Zähler. Profil „Ruhe“ blendet den Banner auf 45 % ab.

**Sprache & Video**: Mikrofon (Testen) mit Pegelanzeige (12 Balken, 4 × 24 px), Lautsprecher (Testton), Kamera (Vorschau); Rauschunterdrückung, Echounterdrückung, Klingeln, Videoqualität (Auto/720p/1080p); Hinweis zu verschlüsselten Gruppenanrufen bis acht Mitglieder.

**Sicherheit & Geräte**: Dieses Gerät (Chip „Nicht bestätigt“ + „Jetzt bestätigen“), Schlüsselsicherung („Wiederherstellung testen“, Recovery-Key anzeigen), Meine Geräte (bestätigt/nicht bestätigt, Abmelden), Privatsphäre (Lesebestätigungen global statt pro Chat, Schreibanzeige, Schlüssel an unbestätigte Geräte teilen, PIN-Sperre, Auto-Sperre 5 Min./15 Min./1 Std.), Klartext-Räume (gesperrt). Seite scrollt.

**Konten**: Angemeldete Konten (Aktiv/Pausiert), Konto hinzufügen, „Konto erstellen“ mit kuratierten Servern (Audit, Roadmap 7), Medien-Cache leeren, Diagnosebericht ohne Nachrichten und Schlüssel.

### 3. Personenseite (2o, 2p)
Kopf 64 px mit Brotkrumen „Chats › Mara Köhler“. Links (480 px): Avatar 72, Name 24 px, Matrix-ID, Chip „Verifiziert“, Aktionen (Nachricht, Anruf, Video), Gemeinsame Räume, Direktchat-Verläufe („Aktueller Chat“, „Älterer Raum“ mit „Öffnen“), „Person ignorieren“ (Farbe `er`). Rechts: Warnkarte „Neues Gerät seit gestern, 18:32“ mit „Gerät prüfen“, Geräte der Person (Pixel 8, Windows-PC, Browser Firefox nicht bestätigt), Identitätsschlüssel (Monospace 15 px, 8 Vierergruppen) mit Hinweis auf Änderungsanzeige, Letzte Anrufe (eingehend, ausgehend Video, verpasst).

## Interactions & Behavior
- Chips filtern die Liste. Wechsel lässt die Zeilen gestaffelt (25 ms) einblenden.
- Sparkle-Button und „⋯“ öffnen/schließen KI-Leiste und Menü, Status-Chip das Popover.
- Zeit/Haken: nur neueste Nachricht oder Hover. Zustandskette Sendet → Gesendet → Gelesen, Fehler → „Erneut senden“.
- Einstellungen wirken sofort, ohne „Übernehmen“. „Zurücksetzen“ stellt Darstellung auf Standard.
- Fokusring: 2 px Akzent mit 2 px Abstand (`:focus-visible`), nie der Browser-Standard.
- Hover: Hintergrund auf `hov`. Drücken: Scale 0,96.
- Loading: Ring (Haken), Fortschrittsbalken (Installieren), Ring im Button (Bestätigen).

### Bewegung
Nur `opacity`, `transform` und gezielte Größenübergänge. Alles entfällt bei `prefers-reduced-motion` und App-Schalter „Bewegung reduzieren“. Spring = `cubic-bezier(.34,1.56,.64,1)`.

| Element | Ablauf | Dauer |
|---|---|---|
| Sendehaken | Ring dreht, Haken dreht/skaliert 0,3 → 1 | 0,45 s Spring |
| Lesehaken | zweiter Haken löst sich, +6 px, Versatz 0,12 s | 0,45 s Spring |
| Zeit und Haken | max-width 0 → 320 px, Padding, Opacity | 0,35 s ease |
| Lesemarke | Höhe 0 → 22 px, Avatar skaliert 0,4 → 1 | 0,3 / 0,4 s |
| Neue Nachricht | 10 px von unten, Opacity | 0,3 s ease-out |
| Popover, Menü | 6 px, Scale 0,97 → 1, Schließen rückwärts | 0,18 s |
| KI-Leiste | Breite 0 ↔ 340 px, Inhalt fest 340 px | 0,3 s |
| Chips | Label max-width 0 → 90 px, Punkt-Pop | 0,3 s / 0,35 s |
| Chatliste | Filterwechsel gestaffelt, Auswahl-Hintergrund | 0,3 s / 0,18 s |
| Gerätestatus | Schild pulsiert (Scale 1 → 1,18), Wechsel Schild → Haken, Chip grün | 2,4 s Puls / 0,3–0,45 s |
| „Schreibt“ | Punkte versetzt 0,15 s, Zeile klappt auf | 1,2 s / 0,25 s |
| Akkordeon | Pfeil 180°, Inhalt 4 px von oben | 0,25 / 0,2 s |
| Installieren | Balken, Schalterknopf gleitet | 1,6 s / 0,15 s |
| Pegelanzeige | 12 Balken, Skalierung 0,25 → 1, Versatz 0,07 s | 1 s |
| Live-Vorschau | Rundung, Abstand, Farbe, Schrift, Hintergrund | 0,25–0,4 s |

## State Management
- Chat: `activeChip`, `activeRow`, `aiPanelOpen`, `composerMenuOpen`, `devicePopoverOpen`, `deviceTrust` (`no` | `verifying` | `done`), `hoveredMessage`.
- Nachricht: `sendState` (`sending` | `sent` | `read` | `failed`), `readPointer` (Index der zuletzt gelesenen eigenen Nachricht), `sentAt`, `readAt`.
- Darstellung (`ds`): `theme`, `accent`, `style`, `mineBubble`, `meta` (`in` | `out`), `radius`, `corners`, `gap`, `padding`, `font`, `size`, `background`. Persistieren wie bestehende Präferenzen, Schlüssel nicht umbenennen.
- Erweiterungen: je Erweiterung `installed`, `installing`, `enabled`. Reiter und Auswahl.
- Einstellungs-Toggles und -Segmente je Schlüssel (Profil, Ton, Videoqualität, Sperrzeit …).
- Daten: Räume, Geräte, Verifizierung, Verschlüsselungsstatus und Lesebestätigungen kommen aus dem Matrix-Connector (`src/connector.ts`, `src/matrix.ts`). Anrufverlauf nur lokal aus vorhandenen Events.
- Listen, die bei jedem Sync rendern, bauen nur bei geänderter Signatur neu auf (Randbedingung aus dem Briefing). Das gilt für Chatliste, Verlauf und die neue Lesemarke.

## Design Tokens
Die Artboards nutzen diese Namen. In `src/style.css` unter `:root` als `light-dark()`-Paare ergänzen und auf vorhandene Variablen abbilden.

| Token | Dunkel | Hell |
|---|---|---|
| `bg` Grund | `#161826` | `#f3f5fe` |
| `pn` Panel | `#1d1f2e` | `#e4e7f5` |
| `pp` Popover | `#232532` | `#f3f5fe` |
| `tx` Text | `#e9e9ed` | `#292b31` |
| `mu` gedämpft | `#b2b6ca` | `#4b4f5e` |
| `ln` Linie | `#3f424d` | `#b2b6ca` |
| `ln2` starke Linie | `#595d6c` | `#9397ab` |
| `ac` Akzent | `#9184d9` | `#5d5294` |
| `act` Akzenttext | `#b5abfc` | `#423a6a` |
| `onac` Text auf Akzent | `#161826` | `#f5f4ff` |
| `sel` Auswahl | `#2b2741` | `#d2cefd` |
| `av` Avatar | `#2b2741` | `#d2cefd` |
| `hov` Hover | `#232532` | `#d9dcee` |
| `mb` / `mbt` eigene Blase | `#423a6a` / `#f5f4ff` | `#5d5294` / `#f5f4ff` |
| `wn` / `wnbg` Warnung | `#e8b95f` / `#2e2718` | `#7a4a00` / `#fbefd5` |
| `ok` / `okbg` bestätigt | `#7fcf9f` / `#16301f` | `#1f6b44` / `#dff3e6` |
| `er` Fehler | `#f2958c` | `#a3261b` |
| `shd` Schatten | `rgba(0,0,0,.65)` | `rgba(41,43,49,.28)` |

Kontraste (Text auf Fläche) gemessen: dunkel gedämpft 8,1:1, aktiver Chip 6,9:1, Warnung 8,1:1, eigene Blase 9,4:1; hell gedämpft 6,6:1, aktiver Chip 6,8:1, Warnung 6,6:1, eigene Blase 6,2:1, Text 13:1. Mindestwert 4,5:1 einhalten.
- Schrift: Inter. Größen 11, 12, 13, 14 (Standard), 15, 16, 20, 24 px. Gewichte 400, 500, 600. Überschriften nicht über 500.
- Radien: 4 (Inline-Code, Ecke), 6 (Format-Buttons), 8 (Buttons, Felder), 12 (Blasen, Popover, Karten), 14 und 16 (Chips), 50 % (Avatare). Auf `--radius-sm/md/lg/pill` abbilden (Briefing, Priorität 1).
- Abstände: 4er-Raster (2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32).
- Schatten: Popover `0 0 0 1px ln2, 0 16px 40px shd`; Toast `0 0 0 1px ln2, 0 12px 32px shd`.
- Zielgrößen: mindestens 24 px, im Entwurf 28 bis 32 px. Feste Höhen sind `min-height`, damit Schriftgröße und Skalierung nichts abschneiden. Texte brechen um.

## Assets
- `public/brand/icon.png`: App-Logo aus dem Repo (`shik3i/KoalaChat`), im Seitenleistenkopf, im Banner und im Taskleistensymbol.
- Icons im Entwurf: Phosphor (regular und fill). In der App stattdessen eigene 24-px-Striche (`currentColor`) ergänzen: chats-circle, chat-circle-dots, users-three, envelope-simple, archive, plus, sparkle, shield-warning, shield-check, check, checks, circle-notch, warning-circle, text-b, text-italic, text-strikethrough, eye-slash, code, brackets-curly, list-bullets, quotes, link, microphone, dots-three, chart-bar-horizontal, list-checks, clock-countdown, timer, markdown-logo, gear-six, command, palette, bell, puzzle-piece, key, qr-code, waveform, scan, lightning. Vorhandene Icons wiederverwenden.
- Bilder in der Vorschau sind gestreifte Platzhalter. Keine echten Fotos enthalten.

## Offen / bewusst nicht entschieden
- Gruppenchat-Lesemarken (mehrere Avatare).
- IRC-Stil und fünf Hintergründe: laut Audit zur Streichung vorgeschlagen, Entscheidung beim Maintainer.
- „Eigene Erweiterungen aus Datei“ nur als Platzhalter.
- Der Prototyp zeigt Beispieldaten, die Filterlogik prüft nur diese.

## Files
- `KoalaChat Redesign (standalone).html`: Entwurf in einer Datei, offline.
- `KoalaChat Redesign.dc.html`: Quelle des Entwurfs (Design Component). Enthält Markup, Zustandslogik und Bewegungs-Tabelle.
- `support.js`, `_ds/…/styles.css`, `_ds/…/_ds_bundle.js`, `public/brand/icon.png`: Laufzeit und Assets der Quelle.
- `notes/HANDOFF-kurz.md`: Kurzfassung.
- `PROMPT.md`: Startprompt für Claude Code.
- Relevante Repo-Dateien: `src/workspace.ts` (Template), `src/main.ts` (Rendering, Zustand), `src/style.css`, `src/timeline-item.ts`, `src/assistant-panel.ts`, `src/device-verification.ts`, `src/settings.ts`, `src/extension-host.ts`, `extensions/catalog.json`, `locales/de.json`, `locales/en.json`, `test/*.spec.ts`.
