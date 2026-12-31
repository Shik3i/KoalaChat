# Visual-, UX- und Konsistenz-Audit (31. Dezember 2026)

Bestandsaufnahme, Design-System-Härtung und Behebung aller priorisierten Befunde auf Basis von `0.17.8` (Node `26.15.1`).
Vergleichs-Screenshots (vorher/nachher, Dark & Light Mode, 1280×800) wurden lokal mit `node scripts/ui-snapshots.mjs` unter `.local/ui-snapshots-before/` und `.local/ui-snapshots-after/` erzeugt und visuell geprüft.

## 1. Gefundene & behobene Befunde

### P0 — Kaputt / blockierend

| Befund | Ursache | Behebung |
| --- | --- | --- |
| Solides gefülltes Quadrat neben `Statistik` (`#open-stats`) | `.room-action-list > button::before` nutzte `background: currentColor` mit `mask: var(--icon)` ohne `--icon`-Zuweisung | `public/icons/stats.svg` ergänzt, `--i-stats`, `[data-icon="stats"]` und `#open-stats` gebunden |
| Solides gefülltes Quadrat neben `Keyword-Filter` (`#room-keywords-disclosure > summary`) | Kein `--icon`-Binding auf dem Disclosure-Summary | `public/icons/filter.svg` ergänzt, `--i-filter`, `[data-icon="filter"]` und `#room-keywords-disclosure > summary` gebunden |
| Fehlendes Icon für `#open-koala-party` (`data-icon="video"`) | Weder `public/icons/video.svg` noch `[data-icon="video"]` vorhanden | `public/icons/video.svg` ergänzt, `--i-video` und `[data-icon="video"]` gebunden |
| Fehlende defensive Mask-Absicherung | Unbekanntes/ungesetztes `--icon` fiel auf eine komplett gefüllte Farbfläche zurück | `:root { --icon: none; }` gesetzt (fehlendes Icon bleibt unsichtbar statt Klotz); neuer automatischer Test [test/icon-integrity.spec.ts](../test/icon-integrity.spec.ts) prüft alle `--i-*`, `[data-icon]`, `dataset.icon`, `icons/*.svg`-Referenzen und Raum-Menü-Bindings |
| Koala-Avatar und Sprechblase überdeckten die Überschrift `KI-Assistent` | `#ai-panel-koala` in `src/koala.css` hatte `overflow: visible` und eine nach rechts verschobene `.koala-bubble` | In eine saubere `32×32`-Box mit `overflow: hidden`, dezentem Akzent-Hintergrund und `object-fit: contain` gefasst; überlappende Header-Blase ausgeblendet |
| Verschlossenes Schloss-Icon bei unverschlüsselten Räumen (`#chat-head`) | `src/workspace.ts` renderte statisch `icon("lock")` unabhängig vom Verschlüsselungszustand | `#encryption-icon` ergänzt; `src/main.ts` schaltet zwischen `lock` und neuem `unlock` (`data-state="warn"`) um |
| Trennlinie schnitt durch `<legend>`-Text in Einstellungen → Benachrichtigungen | `border-top` auf `#notification-profiles` / `#notification-placement` lief direkt durch das `legend`-Element | `border-top` mit `float: left; width: 100%;` und `clear: both` auf dem folgenden Hinweistext bereinigt |

### P1 — UX, Struktur & visuelle Konsistenz

| Befund | Ursache | Behebung |
| --- | --- | --- |
| Überladenes Raum-Menü (`#room-actions`) mit Scrollbar, Box-in-Box-`Keyword-Filter`, 3 rohen `<select>`s und doppelten Export-Wegen | ~28 flache Einträge in einer `min(20rem, 72vw)`-Liste, abweichendes Styling zu `#composer-options` | Einheitliches `.menu-panel`/`.menu-row`/`.menu-group`-System auf Basis von `#composer-options`; **Hauptansicht ohne Scrollbar in 1280×800**, saubere Trennlinien zwischen Primäraktionen, Organisation, kompaktem `LESESTATUS`-2×2-Raster, Sub-Menüs und Gefahrenzone; 2 Slide-Sub-Views (`Raum-Einstellungen` & `Darstellung & Export`) mit `‹ Zurück`, `ArrowLeft`/`Escape`-Rücksprung und Pfeiltasten-Navigation |
| 81 native `<select>`-Boxen mit OS-Standardpfeilen und abgeschnittenem Text | Inkonsistente Höhen/Paddings, fehlender Custom-Chevron, zu enge Spalte (`18rem`) | Einheitliches CSP-sicheres Styling (`appearance: none`, `public/icons/chevron-down.svg`, `padding-right: 2.15rem`, `text-overflow: ellipsis`, Hover-/Disabled-States, `forced-colors`-Fallback). Begründung: Native `<select>`-Semantik erhält volle A11y, Typeahead, OS-Popup-Stabilität und Playwright-`.selectOption()`-Kompatibilität; kompakte häufige Optionen im Raum-Menü (`#room-mute-duration`) zusätzlich als **Chip-Gruppe** (`Aus · 1 Std. · 8 Std. · 24 Std.`) |
| Nachrichten-Kontextmenü (`#message-context-menu`) ohne Icons bei 3 Aktionen und falscher Gefahren-Sortierung | `Als Bot markieren`, `Lokal übersetzen`, `QR-Code erzeugen` ohne Icon; `Nachricht melden` (rot) stand oberhalb von `Auswählen` und `QR-Code erzeugen` | Icons `bot.svg`, `globe.svg`, `qr.svg` ergänzt und in `openContextMenu` aufgelöst; alle `danger`-Einträge konsequent ans Menüende hinter einen Separator sortiert; zusätzlicher Trenner vor KI-/Übersetzungs-Aktionen |
| `#ai-panel`-Einstellungen und `#llm-settings-dialog` verschoben | Unruhiges 2-Spalten-Raster im KI-Panel (`Geschwindigkeit testen` / Checkbox neben `Entladen`); `accent-picker-row` zentrierte Buttons vertikal gegen Label+Input statt an der Eingabezeile | `.ai-panel-span-2` und `.ai-panel-fast-actions` eingeführt; `#llm-settings-dialog` auf `min(38rem, 94vw)` erweitert (Titel einzeilig) und `.field-action-row` (`align-items: flex-end`) für `API-Key`/`Modell-ID` eingeführt |
| Rohe Unicode-Steuersymbole als Icons | `▶` in Motion Studio (`src/settings.ts`), `⋯` in Mitschrift-Aktionen (`src/call-transcript-settings.ts`), `✓` in Diktat/Inbox/Ungelesen-Übersicht | Durch echte SVGs (`play.svg`, `more.svg` bzw. Inline-Checkmark-/Close-SVGs) ersetzt |
| Toast `#send-status` verdeckte Warnbanner bzw. Composer-Aktionen / KI-Panel | Feste Position `top: 5rem; left: 50%` kollidierte mit dem `WARNUNG`-Banner; bei `bottom: 5.25rem` mit `#composer-options` | Position auf `bottom: 6.8rem; right: 1.25rem` gelegt; bei offenem `#ai-panel` (≥ 900 px) automatisch um `340px` nach links versetzt |
| `ext-card-title` Umbruch bei `Barrierefreie Schriften (Vorlage)` | Titel konnte im Kartenkopf neben dem `Mitgeliefert`-Tag umbrechen | `min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;` ergänzt |
| Doppelte Icons im selben Bereich (Composer, Raum-Menü, Kontextmenü) | `#dictate-draft` (Speech-to-Text) und `#record-voice` (Sprachnachricht) nutzten beide ein Mikrofon; `#room-avatar-set` und `#room-wallpaper-set` nutzten beide `image`; im Kontextmenü teilten sich `Kopieren`/`Quelltext kopieren` (`copy`) und `Mit KI erklären`/`Im KI-Tab weiterführen` (`sparkle`) dasselbe Icon | `#dictate-draft` nutzt jetzt ein eigenes **Sprachwelle-zu-Text**-Icon (`dictate` in `src/workspace.ts`, `#record-voice` behält `mic`); `#room-avatar-set` nutzt `user-circle.svg` (statt `image`); `bots.copySource` nutzt `code.svg`; `timeline.aiContinueInTab` nutzt `external.svg` |
| `scripts/ui-snapshots.mjs` brach bei geschlossenem `#composer-extra` ab und zeigte Light-Mode-Settings dunkel | `#composer-options` liegt im eingeklappten `#composer-extra`; `#open-settings` setzte das gespeicherte Schema zurück | `#composer-expand` wird vor `#composer-options` geöffnet/geschlossen; `room-actions-settings`, `room-actions-appearance`, `settings-behavior`, `settings-notifications`, `settings-calls` ergänzt; `dataset.mode` wird nach Öffnen von `#open-settings` konsistent gesetzt |

### P2 — Mikro-Typografie, Motion & Wartbarkeit

- Kürzere, einzeilige Menü-Labels in `locales/de.json` und `locales/en.json` (`Zusammenfassen`, `Raum-Notizen`, `Medien & Links`, `Keyword-Filter`, `Lesestatus`-Chips `Öffentlich` / `Privat` / `Ungelesen` / `Leseposition`, Export-Chips `Markdown` / `JSON` / `HTML` / `TXT`). Die vollständigen Formulierungen bleiben als `aria-label` / `title` erhalten (Screenreader- & Test-Kompatibilität).
- Kontakt-ID (`#direct-user`) im DM-Raum-Menü als ruhige Monospace-Kopfzeile, per Klick kopierbar mit Bestätigungs-Toast.
- Sanfte GPU-freundliche Sub-View-Übergänge (`.menu-view` mit `transform`/`opacity` über bestehende `--dur-fast` / `--ease-snappy`-Tokens, kompatibel mit `prefers-reduced-motion` und `data-reduce-motion="true"`).
- Doppelte/widersprüchliche CSS-Regeln rund um `.room-action-list`, `.composer-options > .room-action-list`, `.room-keywords-disclosure` und `#folder-assign summary` zusammengeführt.

## 2. Neue Icons (`public/icons/`)

Einheitliches `24×24`-Grid, `fill="none"`, `stroke-width="1.8"`, `stroke-linecap="round"`, `stroke-linejoin="round"`:

`bot.svg`, `chevron-down.svg`, `chevron-left.svg`, `chevron-right.svg`, `code.svg`, `external.svg`, `filter.svg`, `globe.svg`, `more.svg`, `palette.svg`, `play.svg`, `qr.svg`, `sliders.svg`, `stats.svg`, `user-circle.svg`, `video.svg`.

## 3. Feature-Erhalt (Mapping alter Pfad → neuer Pfad)

Kein einziges Feature, keine DOM-ID und kein Event-Hook wurde entfernt:

| Funktion / ID | Alter Ort | Neuer Ort |
| --- | --- | --- |
| `#direct-user` (DM-Matrix-ID) | Flacher Text oben in `#room-actions` | Kopierbare Kontext-Kopfzeile oben in `#room-actions` |
| `#summarize-room`, `#toggle-scratchpad`, `#toggle-media`, `#open-stats` | Flache Liste in `#room-actions` | Hauptansicht, Gruppe 1 (Primäraktionen) |
| `#favorite`, `#pin-room`, `#archive-room`, `#folder-assign`, `#direct-histories`, `#reinvite-direct`, `#start-group-from-direct`, `#invite-member`, `#mute-room` | Flache Liste in `#room-actions` | Hauptansicht, Gruppe 2 (Organisation) |
| `#mark-read`, `#mark-read-private`, `#mark-unread`, `#save-read-position` | 4 lange Zeilen in `#room-actions` | Hauptansicht, Gruppe 3 (`LESESTATUS`-2×2-Raster, volle `aria-label` erhalten) |
| `#room-notifications`, `#room-mute-duration`, `#room-read-mode`, `#room-bot-toggle`, `#room-keywords-disclosure` | Mittig in `#room-actions` | Sub-View `Raum-Einstellungen ›` (Stummschaltdauer zusätzlich als `#room-mute-chips`) |
| `#room-avatar-set`, `#room-wallpaper-set`, `#room-wallpaper-reset` | Unten in `#room-actions` | Sub-View `Darstellung & Export ›` → `DARSTELLUNG` |
| `#export-chat` (Markdown), `#room-export-json`, `#room-export-html`, `#room-export-txt` | Getrennt an zwei Stellen in `#room-actions` | Sub-View `Darstellung & Export ›` → `VERLAUF EXPORTIEREN` (ein Ort, 2×2-Raster) |
| `#leave` | Unten in `#room-actions` | Hauptansicht, Gefahrenzone unten abgetrennt |

## 4. Ausgeführte Prüfungen & offene Abnahme

- `git diff --check` — grün (0 Whitespace-Fehler).
- `npm run typecheck` — grün (`tsc --noEmit && tsc -p tsconfig.desktop.json --noEmit`).
- `npm run build` — grün (Desktop TypeScript, Native Build, Vite Bundle).
- `npx playwright test test/icon-integrity.spec.ts --project=unit` — grün (**2/2 bestanden**, inkl. Duplikat-Icon-Prüfung für Composer, Raum-Menü und Kontextmenü).
- `node scripts/ui-snapshots.mjs --out=.local/ui-snapshots-after` — grün; Dark- & Light-Screenshots manuell inspiziert (Raum-Menü Hauptansicht, `Raum-Einstellungen`, `Darstellung & Export`, Kontextmenü, Composer-Menü, Einstellungen Darstellung/Verhalten/Benachrichtigungen/Sprache & Video/Sicherheit, KI-Panel, KI-Endpunkte-Dialog).
- `npx playwright test --project=unit --workers=4` — grün (**294/294 bestanden** in 29,3 s, inkl. `test/icon-integrity.spec.ts` mit Duplikat-Guard und DE/EN-Schlüssel-/Platzhalter-Parität in `test/audit-0.7.2.spec.ts`).
- `node scripts/ui-snapshots.mjs --out=.local/ui-snapshots-0180` — grün; 0.18.0-Screenshots inspiziert (`dark-workspace`, `dark-settings`, `dark-settings-behavior`, `dark-settings-security`, `dark-ai-panel`, `light-room-actions`).
- **0.18.0-Nachschlag umgesetzt:** Suchmodus-Hinweis kurz in den `#settings-search`-Platzhalter verlegt (`Suchen (Wörter & Synonyme) …` / `Suchen (semantisch) …`, Zeile `#settings-search-mode` entfernt); sachfremde Optionen aus **Sicherheit & Geräte** nach **Darstellung → Erweiterte Darstellung** (`pref-focus-ring-boost`, `pref-ui-saturation`, `pref-autoplay-gifs`, `pref-pause-pet-battery`), **Bedienung → Erweitert** (`pref-developer-mode`, `pref-streamer-mode`), **Benachrichtigungen** (`pref-badge-mentions-only`) und **Sprache & Video** (`pref-mirror-local-video`) verschoben; kompaktes einzeiliges Klartext-Warnbanner; Composer-Placeholder & Sendetaste-Optionen ohne Abschneiden gekürzt; restliche 10 `"×"`-Buttons durch Inline-SVGs ersetzt; `icon()`-Strichstärke auf `1.8` vereinheitlicht.
- **Offen (`npm run verify` / Synapse-Labor):** Docker Desktop lief in dieser Umgebung nicht (`npipe:////./pipe/dockerDesktopLinuxEngine` nicht erreichbar), daher konnten die Synapse-gebundenen `lab-parallel`-/ `lab-serial`-Suiten und `benchmark-timeline --check` nicht automatisch ausgeführt werden. Die in `test/desktop.spec.ts`, `test/push-rules.spec.ts`, `test/search-and-folders.spec.ts`, `test/room-stats.spec.ts` und `test/llm-collab-and-ux.spec.ts` genutzten IDs, Sichtbarkeiten und `aria-label`-Namen wurden gezielt erhalten.
