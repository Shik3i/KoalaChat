# KoalaChat Desktop – Produkt- und Interface-Audit vom 4. Dezember 2026

Geprüft: Arbeitsbaum `main` (`bfa9bb6`), Windows-Desktop 0.1.0 Alpha. Grundlage sind Code, Lokalisierung und die vorhandenen Screenshots unter `.local/ui-snapshots/`, `.local/gui-*.png` und `.local/ui-audit/`. Es wurden keine neuen Screenshots erzeugt und keine Laufzeitmessungen durchgeführt. Pixelangaben stammen aus den Screenshots (1600 × 1000) und sind mit „Screenshot“ gekennzeichnet. Sicherheits- und Performance-Audit vom 3. Dezember gelten als Randbedingung und werden nicht wiederholt.

## 1. Fazit

- Der Funktionsumfang liegt bei einem Solo-Projekt in Alpha deutlich über dem, was die Oberfläche tragen kann. Das Hauptproblem sind fehlende Rückmeldung und Ordnung: Sendezustände, Updates, Gerätevertrauen und Navigation. Funktionen fehlen weniger.
- Der wichtigste Hebel ist der **Vertrauens- und Lebenszyklus-Pfad**: Ein Nutzer muss nach der Anmeldung verstehen, ob sein Gerät vertrauenswürdig ist. Er muss sehen, ob eine Nachricht angekommen ist, und erfahren, dass es eine neue Version gibt. Alle drei Punkte sind im Code angelegt, aber nicht zu Ende geführt.
- Größter Einzelbefund: Signierte Update-Manifeste werden nur im Release-Skript geprüft. Die App selbst sucht nie nach Updates (`desktop/updater.cts:56`, Verwendung nur in `scripts/verify-release.mjs` und `test/web-and-release.spec.ts`). Wer 0.1.0 installiert hat, erfährt von 0.2 nichts.
- Die Informationsarchitektur hat drei Filterebenen übereinander: Ansichten, Aktivitätsfilter und weitere Ansichten. Dazu kommen zwei fast gleiche Icons und doppelt belegte Begriffe.
- Positiv: Klartext-Sperre, Offline-Outbox, lokale Erweiterungen und KI mit eigenem Endpunkt sind ein glaubwürdiges Profil („privat by default, lokal erweiterbar“). Dieses Profil ist im Produkt aber kaum sichtbar.

## 2. Produktthese

| Frage | Antwort |
|---|---|
| Für wen | Technikaffine Matrix-Nutzer unter Windows, die Element zu schwerfällig finden und Datenschutz ernst nehmen. Kleine Gruppen (Familie, Freundeskreis, kleines Team bis acht Personen). |
| Gegen wen | Element Desktop (gleiches Protokoll, gleiche Zielgruppe). Signal und Discord sind Referenz für Bedienung, aber keine direkte Wechselquelle. Ihre Nutzer haben andere Kontakte und kein Matrix-Konto. |
| Ein Satz | „Der Matrix-Client, der standardmäßig nichts unverschlüsselt sendet und Transkription, OCR und KI auf deinem eigenen Rechner oder Endpunkt ausführt.“ |
| Sichtbarkeit des Vorteils | Gering. Die Klartext-Sperre erscheint nur als Warnung (`src/workspace.ts:267`). Lokale Verarbeitung liegt unter Einstellungen → Erweiterungen. Die KI-Navigation bleibt ohne Profil verborgen (`src/main.ts:2045`). Der Login nennt keinen dieser Punkte (`.local/ui-snapshots/dark-login.png`). |

## 3. Feature-Audit

| Bereich | Befund | Beleg | Kategorie | Empfehlung |
|---|---|---|---|---|
| App-Update | Manifestprüfung (Ed25519/SHA-512) existiert, wird aber nur vom Release-Skript und von Tests aufgerufen. Keine Update-Prüfung, kein Hinweis und kein Dialog in der App. Der einzige Update-Knopf betrifft Erweiterungen. | `desktop/updater.cts:56`, `scripts/verify-release.mjs`, `src/settings.ts:290` | unfertig | Prüfung beim Start und alle 24 h gegen ein Manifest auf GitHub Releases. Bei neuer Version ein Banner mit Release-Notes-Link, Download nach Bestätigung. |
| Konto anlegen | Kein Registrierungspfad. Der Login bietet Passwort und SSO, dazu einen Link „Noch kein Konto? Was ist Matrix?“. | `locales/de.json:64`, `.local/ui-snapshots/dark-login.png`; `grep register` ohne Treffer außerhalb `src/i18n.ts` | fehlt | Kein eigenes UIAA-Formular. Den Link in „Konto erstellen“ umwandeln: kurze Erklärung, zwei bis drei kuratierte Homeserver mit Registrierungs-URL, Rückkehr in den Login. |
| Gerätevertrauen | Dauerbanner „Dieses Gerät muss verifiziert werden, um neue Raumschlüssel zu erhalten.“ Die Aktion öffnet die Geräteeinstellungen, nicht den Verifizierungsablauf. Onboarding-Schritt 1 wiederholt dieselbe Aufforderung. | `locales/de.json:169-171`, `src/main.ts:2900-2909`, `.local/ui-snapshots/dark-onboarding.png` | unfertig | Banner-Aktion „Jetzt bestätigen“ startet direkt QR/SAS bzw. Recovery-Key-Eingabe. Text ohne „Raumschlüssel“ (siehe Design S3). |
| Sendezustand | Eigene Nachrichten zeigen nur ein „✓“ als `aria-hidden`-Textzeichen. „Wird gesendet“, „in Outbox“ und „fehlgeschlagen“ erscheinen nicht an der Nachricht, sondern als Textzeile unter dem Composer. | `src/timeline-item.ts:451-456`, `src/main.ts:173`, `src/style.css:737` | unfertig | Zustand pro Nachricht (siehe Design D3). Ist bereits Roadmap P1 „Timeline-Zustände“. |
| Anrufverlauf | Kein Verlauf. Nur unbeantwortete Direktanrufe erscheinen im persönlichen Eingang. | `src/inbox.ts:43`; `grep "callHistory\|Anrufverlauf"` ohne Treffer | fehlt | In die Personenansicht integrieren (Roadmap Punkt 6), keine eigene Ansicht. |
| Kontakte | Ansicht „Kontakte“ existiert, filtert aber die Raumliste bzw. sucht im Verzeichnis. Keine Personenseite mit Geräten, Verifizierungsstatus, gemeinsamen Räumen und Anrufen. | `src/main.ts:1567`, `src/main.ts:2026`, `src/workspace.ts:35` | unfertig | Personenseite als zentraler Ort für Vertrauen (Roadmap P0 „Gerätevertrauen“). |
| Benachrichtigungen | Profile (Alle, Erwähnungen, Fokus, Ruhe), Vorschau und Ton existieren, liegen aber unter „Bedienung“. Eine eigene Seite fehlt. Pfad: Zahnrad → Bedienung → Abschnitt finden = 2 Klicks + Scrollen, ohne Hinweis im Seitennamen. | `src/settings.ts:174`, `src/settings.ts:193-216`, `locales/de.json:729-739` | unauffindbar | Eigene Seite „Benachrichtigungen“. Raum-Override aus den Raumaktionen dorthin verlinken. |
| KI-Workspace | Navigationseintrag nur sichtbar, wenn bereits ein Profil existiert. Zugang ohne Profil nur über `Strg+P` → „KI-Workspace öffnen“ oder Einstellungen → Erweiterungen. | `src/main.ts:2045`, `src/main.ts:619-620`, `docs/desktop-interface-design.md` (Punkt 3) | unauffindbar | Bewusst so lassen, aber auf der Erweiterungsseite eine Karte „KI einrichten“ mit Datenschutzhinweis und einen Eintrag im Onboarding-Schritt 4 ergänzen. |
| KI-Raumhost (Doku) | Die Funktionsübersicht beschreibt einen geteilten Raum-Host, der in Gruppen antwortet. Der Code macht `@ki` zu einer privaten Frage an das eigene Profil. Nur eigene Eingaben lösen sie aus, Teilen ist optional. | `docs/desktop-features.md:6` vs. `src/main.ts:3675-3676`, `locales/de.json:598` | unfertig (Doku) | `desktop-features.md` an den Code anpassen. Das private Verhalten ist die bessere Variante. |
| Befehlspalette | Gebaut, 22 lokalisierte Befehle in `main.ts`. Das Onboarding nennt das falsche Kürzel `Strg+K` statt `Strg+P`. `Strg+K` fokussiert den Raumfilter. | `locales/de.json:1340`, `locales/en.json:1340`, `src/shortcuts.ts:2`, `src/workspace.ts:57`, `src/workspace.ts:65` | unauffindbar | Quick Win 1. |
| Suche | Vorhanden mit Filtern. Ergebniszeilen zeigen Raum und Absender, aber kein Datum. Bei vielen Treffern aus einem Raum sind die Zeilen nicht unterscheidbar. | `.local/gui-search-filters.png`, `src/style.css:195` | unfertig | Datum rechts in `.search-result` ergänzen und den Treffer hervorheben (`<mark>`). |
| Migration von Element | Raumschlüssel-Export/-Import als Datei fehlt. Wiederherstellung über Secret Storage/Recovery-Key funktioniert. | `grep "exportRoomKeys\|importRoomKeys"` ohne Treffer, `src/recovery-settings.ts` | fehlt | Niedrige Priorität, da Recovery-Key den Hauptfall abdeckt. Import einer Element-Schlüsseldatei erst auf Nachfrage. |
| Backup-Assistent | Schlüsselsicherung ist eine Einstellungsseite. Ein geführter Test-Restore fehlt. | `src/settings.ts:461`, `docs/desktop-next-roadmap.md:19` | unfertig | In den Vertrauensfluss einbauen (Roadmap Punkt 2). |
| Windows: Sprungliste | Keine `setUserTasks`/`setJumpList`. Tray, Overlay-Badge und Single-Instance sind vorhanden. | `desktop/main.cts:67`, `desktop/main.cts:186`, `desktop/main.cts:873`; `grep setUserTasks` ohne Treffer | fehlt | Quick Win nach 0.2: „Neue Unterhaltung“, „Sperren“, „Notizen an mich“. |
| Windows: Drag & Drop | Ablage auf dem Unterhaltungsbereich vorhanden. | `src/main.ts:1771` | in Ordnung | – |
| Raumaktionen | „Öffentlich als gelesen markieren“, „Privat als gelesen markieren“, „Als ungelesen markieren“ und „Leseposition am Verlaufsende speichern“ stehen nebeneinander. Das sind vier Lesestatus-Einträge in einem Menü mit zehn Einträgen. | `.local/ui-snapshots/dark-room-actions.png` | unfertig | Streichliste Punkt 2. |

## 4. Design-Audit

### Fünf Defekte

| # | Defekt | Beleg | Vorschlag |
|---|---|---|---|
| D1 | **Navigation: zwei fast gleiche Icons und doppelt belegte Begriffe.** `recent` und `direct` sind beide Sprechblasen mit zwei Textlinien. Die Kopfzeile sagt „Zuletzt“, die Listenüberschrift darunter „Unterhaltungen“. Der zweite Reiter heißt ebenfalls „Unterhaltungen“, meint aber Direktchats. | `src/workspace.ts:5-6`, `locales/de.json:97-98`, `.local/ui-snapshots/dark-workspace.png` | `recent` → Uhr-Icon (`<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>`). `sidebar.views.direct` → „Direkt“. `.list-label` unter „Zuletzt“ entfernen oder „Neueste zuerst“. |
| D2 | **Zeitstempelzeile über jeder Nachricht.** `.message-meta` steht als eigene Zeile über dem Text (`margin-bottom: .18rem`, `font-size: .8rem` ≈ 11 px bei 14 px Basis). In Folgen desselben Absenders wiederholt sich die Uhrzeit pro Blase. Das kostet laut Screenshot rund 20 px Höhe pro Nachricht. | `src/style.css:570-571`, `.local/ui-snapshots/light-workspace.png` | Bei `article.grouped` die `time` ausblenden und nur bei `:hover`/`:focus-within` rechts oben einblenden. Sonst `time` als `float: inline-end` in die letzte Textzeile. `font-size: .75rem`, `font-variant-numeric: tabular-nums`. |
| D3 | **Sendezustände nicht an der Nachricht.** Zugestellt = „✓“ als Text, `display: block` in eigener Zeile, `aria-hidden`. Kein visueller Zustand für ausstehend oder fehlgeschlagen. Fehler stehen in `#send-status` unter dem Composer. | `src/timeline-item.ts:451-456`, `src/style.css:572`, `src/style.css:737`, `src/main.ts:173` | `article[data-send="pending\|queued\|failed\|sent\|read"]`. Pending: `opacity: .7` + Uhr-Icon. Failed: `border-color: var(--danger)` + Inline-Button „Erneut senden“. Icon aus `public/icons` mit `currentColor` in `.message-meta`, `aria-label` statt `aria-hidden`. |
| D4 | **Kein Radius- und Abstandssystem.** 88 `border-radius`-Deklarationen mit 15 verschiedenen Literalwerten (5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 22, 999 px) neben `--round: 15px`. 29 verschiedene `gap`-Werte in rem. Kein `--space-*`-Token. | `src/style.css:18`, `src/style.css` (`grep -o "border-radius: …" \| sort \| uniq -c`) | Tokens unter `:root`: `--radius-sm: 6px` (Chips, Code), `--radius-md: 10px` (Buttons, Inputs, Menüs), `--radius-lg: 14px` (Composer, Dialoge, Karten), `--radius-pill: 999px`. `--round` bleibt nur für Blasen. `--space-1: .25rem` bis `--space-6: 1.5rem` in 0,25-rem-Schritten, Bestand schrittweise mappen. |
| D5 | **Nachrichtenaktionen: unsichtbar und zu kleine Zielfläche.** `.message-actions` hat `opacity: .02` außer bei Hover/Fokus. Die Hover-Leiste ist im dunklen Theme kaum lesbar. `.message-action` mit `padding: .14rem .34rem` und `font-size: .74rem` ergibt etwa 21 px Zielhöhe (Schätzung), unter WCAG 2.5.8 (24 px). | `src/style.css:573-583`, `.local/ui-snapshots/dark-message-actions.png` | `.message-action { min-height: 1.75rem; min-width: 1.75rem; }`. Hover-Leiste als schwebende Toolbar mit `background: var(--panel)`, `border: 1px solid var(--line)`, `box-shadow` und `color: var(--ink)` statt `--muted`. |

Kleinere Befunde ohne eigene Nummer: Der Platzhalter der Einstellungssuche ist abgeschnitten („Einstellungen suche“, Soll `locales/de.json:718`, `.local/ui-snapshots/dark-settings.png`). `#draft:focus-visible { outline: none }` (`src/style.css:717`) verlässt sich auf eine 1-px-Rahmenfarbe am Composer (`src/style.css:714`). Für einen klaren Fokus `#composer:focus-within { box-shadow: 0 0 0 2px var(--accent) }`.

### Drei Strukturprobleme

| # | Problem | Beleg | Vorschlag |
|---|---|---|---|
| S1 | **Informationsarchitektur: drei Filterebenen.** Ebene 1: sechs Ansichten (`recent`, `direct`, `group`, `contacts`, `search`, `ai`), davon sind vier Sichten auf dieselbe Raumliste. Ebene 2: Aktivitätsfilter Alle/Ungelesen/Einladungen. Ebene 3: „…“ für Archiv und Lesezeichen. Dazu kommen Raumfilter oben und Ordner in den Raumaktionen. Ein neuer Nutzer kann nicht vorhersagen, wo ein Chat liegt. | `src/workspace.ts:30-37`, `src/workspace.ts:62-75`, `.local/ui-snapshots/dark-workspace.png`, `.local/ui-snapshots/dark-room-actions.png` | Eine Liste „Chats“ mit einer Chip-Zeile: Alle · Ungelesen · Direkt · Gruppen · Einladungen (nur bei > 0) · Archiv. Suche wird zur Eingabe selbst (Raumfilter oben + „In Nachrichten suchen“ als erste Ergebniszeile). Kontakte wird Personenseite. Icon-Leiste nur noch Chats · Kontakte · KI (wenn eingerichtet). |
| S2 | **Einstellungen: Modal mit Übernehmen/Abbrechen und unklaren Kategorien.** Neun Seiten. „Profile“ enthält Theme-Voreinstellungen und Theme-Dateien und gehört damit zur Darstellung, kollidiert aber begrifflich mit Konto-Profilen und KI-Profilen. Benachrichtigungen haben keine eigene Seite. „Geräte“ und „Schlüsselsicherung“ sind getrennt, obwohl beide zum Vertrauen gehören. Die Vorschau ist gut gelöst. | `src/settings.ts:97`, `src/settings.ts:174`, `src/settings.ts:357-366`, `src/settings.ts:448`, `src/settings.ts:461`, `locales/de.json:729-739`, `.local/ui-snapshots/dark-settings.png` | Sechs Seiten: Darstellung (inkl. Voreinstellungen/Theme-Datei) · Benachrichtigungen · Sprache & Video · Sicherheit & Geräte (inkl. Schlüsselsicherung, PIN) · Konten · Erweiterungen & KI. Darstellung sofort anwenden, ohne „Übernehmen“, mit „Zurücksetzen“ in der Seitenkopfzeile. |
| S3 | **Onboarding/Verifizierung erzeugt Druck statt Klarheit.** Bis zu zwei Warnbanner übereinander: Gerätevertrauen gelb, unverschlüsselter Raum rot. Zusammen belegen sie laut Screenshot rund 265 von 1000 px Höhe. Der Gerätetext spricht von „neuen Raumschlüsseln“. Die Aktion führt in die Einstellungen statt in den Ablauf. Das Onboarding verlangt dieselbe Aktion als Schritt 1, mit „Los“-Knöpfen ohne Zielangabe. | `src/workspace.ts:258-272`, `src/style.css:498-516`, `locales/de.json:169-171`, `src/main.ts:1841-1842` (Onboarding-Schritt klickt denselben Banner-Knopf), `.local/ui-snapshots/dark-onboarding.png`, `.local/ui-snapshots/dark-workspace.png` | Ein Statusbereich statt zweier Banner. Gerät: Kopfzeilen-Chip „Gerät nicht bestätigt“ mit Popover („Ohne Bestätigung kannst du ältere verschlüsselte Nachrichten nicht lesen“), Aktion startet direkt QR/Recovery. Unverschlüsselter Raum: Warnung bleibt, aber als einzeilige `.security-banner.danger` mit „Mehr“, nach Freigabe auf den Composer-Rahmen reduziert (`#composer.plaintext-active` existiert, `src/style.css:715`). Onboarding-Buttons nach Ziel beschriften („Gerät bestätigen“, „Palette öffnen“). |

### Barrierefreiheit und Windows-Details

| Thema | Stand | Beleg |
|---|---|---|
| `prefers-reduced-motion` | Vorhanden, global und per Einstellung | `src/style.css:80-88` |
| Fokusring | Global 2 px Akzent. Ausnahmen im Composer und im KI-Composer ohne gleichwertigen Ersatz | `src/style.css:74`, `src/style.css:717`, `src/style.css:1017` |
| Kontrast `--muted` | Gerechnet ca. 7:1 auf `--panel` in beiden Themes (`#54576d`/`#fff`, `#a6a8c0`/`#1b1c28`), unkritisch | `src/style.css:5`, `src/style.css:9` |
| Screenreader | Navigation mit `aria-label`/`title`, Zustellhaken `aria-hidden` (D3) | `src/workspace.ts:70`, `src/timeline-item.ts:454` |
| Zielflächen | Nachrichtenaktionen und Aktivitätsfilter (`padding: .24rem .45rem`, `.76rem`) unter 24 px (Schätzung) | `src/style.css:198`, `src/style.css:583` |
| Tray, Badge, Single-Instance | Vorhanden | `desktop/main.cts:67`, `desktop/main.cts:186`, `desktop/main.cts:873` |
| Sprungliste | Fehlt | siehe Feature-Audit |
| Update-Dialog | Fehlt | siehe Feature-Audit |

## 5. Streichliste

| # | Zusammenlegen oder aufgeben | Begründung | Beleg |
|---|---|---|---|
| 1 | **Ansichten Zuletzt/Unterhaltungen/Gruppen/Kontakte → eine Liste mit Chips** (S1) | Vier Sichten auf dieselben Daten plus zwei weitere Filterebenen. Weniger Code in `main.ts` (Ansichtszweige ab `src/main.ts:2025`) und weniger Testfläche. | `src/workspace.ts:30-37`, `src/main.ts:2025-2045` |
| 2 | **Vier Lesestatus-Aktionen → eine („Als gelesen/ungelesen markieren“)** | Öffentlich vs. privat ist eine Datenschutzeinstellung, keine Aktion pro Raum. Sie gehört global unter Sicherheit („Lesebestätigungen senden“). „Leseposition speichern“ geschieht beim Lesen automatisch und braucht keinen Menüeintrag. | `.local/ui-snapshots/dark-room-actions.png` |
| 3 | **Drei Chat-Stile + fünf Hintergründe + Code-Schriften + Blasenrundung + Theme-Pakete → zwei Stile (Blasen, Kompakt) + Theme-Datei für alles Weitere** | Jede Kombination muss mit Sendezuständen (D3), Gruppierung (D2) und Barrierefreiheit gepflegt werden. Der IRC-Stil verdoppelt die Darstellungsfälle für eine sehr kleine Zielgruppe. Der Theme-Import deckt individuelle Wünsche ab. | `docs/desktop-features.md:7`, `src/style.css:549-559`, `src/settings.ts:357-366` |

## 6. Roadmap 0.2 → 1.0

Sortiert nach Wirkung pro Aufwand. Aufwand in Entwicklertagen (S ≤ 2, M 3–7, L > 7), alles Schätzung.

| # | Punkt | Wirkung | Aufwand | Risiko | Abhängigkeit | Abnahmekriterium |
|---|---|---|---|---|---|---|
| 1 | **In-App-Updateprüfung** mit vorhandener Manifestprüfung, Banner, Release-Notes und manuellem Download/Installieren | 4 | S–M | Betrieb: Schlüsselverwahrung und Manifest-Hosting auf GitHub Releases, kein eigener Server. Ungültige Signatur darf nie zur Installation führen | Roadmap „Update-Betrieb vervollständigen“ (`docs/desktop-next-roadmap.md:8`) | 0.1.x-Build erkennt ein Testmanifest 0.2.0 innerhalb von 60 s nach Start und zeigt den Hinweis. Ein Manifest mit falscher Signatur oder falschem SHA-512 erzeugt keinen Hinweis und einen Diagnose-Eintrag. |
| 2 | **Sendezustände pro Nachricht** (pending/queued/failed/sent/read) mit Inline-Wiederholen (D3) | 4 | M | Stabilität: Outbox und Transaktions-IDs dürfen nicht doppelt senden | Roadmap P1 „Timeline-Zustände“ (`docs/desktop-next-roadmap.md:30`) | Offline senden → Nachricht zeigt „wartet“. Wiederverbinden → „gesendet“ ohne Duplikat. Erzwungener Fehler → roter Zustand + „Erneut senden“ an der Nachricht. Screenreader liest den Zustand vor. |
| 3 | **Vertrauensfluss: ein Statuschip, Direktstart der Verifizierung, Backup-Test** (S3) | 5 | L | E2EE: keine Zusicherung ohne geprüftes Cross-Signing. Texte mit Element-Gegenprobe abnehmen | Roadmap P0 „Gerätevertrauen“ und P1 „Sicherungen“ (`docs/desktop-next-roadmap.md:14`, `:19`) | Frisches Profil: Vom Login bis zum bestätigten Gerät höchstens drei Entscheidungen, ohne die Einstellungen zu öffnen. Ein Test-Restore mit falschem Recovery-Key zeigt eine verständliche Meldung. Parity-Zeile „Gerätevertrauen“ wird grün. |
| 4 | **Navigation vereinheitlichen** (S1, D1, Streichliste 1) | 3 | M | Gering. Bestehende Playwright-Selektoren auf `data-view` anpassen | frei | Jeder Chat ist von „Alle“ aus mit höchstens einem Chip-Klick erreichbar. Die Icon-Leiste hat ≤ 3 Einträge. `npm run ui:snapshots` zeigt keine doppelten Begriffe. |
| 5 | **Einstellungen neu gliedern, Benachrichtigungen als eigene Seite** (S2) | 3 | M | Gering. Migrationen von Präferenzschlüsseln vermeiden, nur die Oberfläche umbauen | Roadmap „Benachrichtigungsprofile“ (`docs/desktop-next-roadmap.md:39`) | ≤ 6 Seiten. „Benachrichtigungen“ in der Einstellungssuche liefert eine Seite. Darstellung wirkt ohne „Übernehmen“. Bestehende Präferenzen bleiben nach Update erhalten. |
| 6 | **Personenseite** (Geräte, Verifizierungsstatus, gemeinsame Räume, Anrufverlauf, Direktchat-Verläufe) | 3 | M–L | Datenschutz: Anrufverlauf nur lokal aus vorhandenen Events, keine neue Speicherung | Baut auf 3 auf | Klick auf Avatar/Namen öffnet die Seite. Ein geänderter Identitätsschlüssel ist dort mit Zeitpunkt sichtbar. Letzte zehn Anrufe mit Richtung und Dauer erscheinen. |
| 7 | **„Konto erstellen“-Pfad** mit kuratierten Homeservern und Rückkehr in den Login | 3 | S | Betrieb: Liste muss gepflegt werden. Keine Empfehlung ohne Prüfung der Server-Bedingungen | frei | Vom Login aus kann ein Nutzer ohne Matrix-Konto in unter drei Minuten mit neuem Konto angemeldet sein (manueller Test auf matrix.org). |

## 7. Quick Wins

| # | Änderung | Beleg | Aufwand |
|---|---|---|---|
| 1 | Onboarding-Kürzel korrigieren: `paletteHint` `Strg+K` → `Strg+P` (de/en), besser aus `shortcutLabel(shortcuts.palette)` erzeugen | `locales/de.json:1340`, `locales/en.json:1340`, `src/shortcuts.ts:2` | < 1 h |
| 2 | Icon `recent` durch Uhr ersetzen, `sidebar.views.direct` → „Direkt“ (D1) | `src/workspace.ts:6`, `locales/de.json:98` | < 1 h |
| 3 | Platzhalter der Einstellungssuche → „Suchen“, damit er nicht abgeschnitten wird | `locales/de.json:718`, `.local/ui-snapshots/dark-settings.png` | < 1 h |
| 4 | Zielflächen: `.message-action` und `#activity-filters button` mit `min-height: 1.75rem` (D5) | `src/style.css:198`, `src/style.css:583` | < 2 h |
| 5 | `desktop-features.md` beim KI-Raumhost an das private `@ki`-Verhalten anpassen (als aktuelle Anleitung zulässig) | `docs/desktop-features.md:6`, `src/main.ts:3675` | < 1 h |

## 8. Nicht jetzt

| Thema | Warum warten |
|---|---|
| SFU / Gruppenanrufe > 8 | Infrastrukturprojekt (Server, Betrieb, Kosten). Die physische Abnahme von 3–8 Teilnehmern steht noch aus (`docs/desktop-next-roadmap.md`, Abschnitt Physische Anrufabnahme). |
| Android | Zweite Plattform verdoppelt Abnahme und Pflege. Zuerst müssen Vertrauensfluss und Sendezustände auf Desktop stimmen, damit sie nicht zweimal neu gebaut werden. |
| Web-Abnahme | Docker-Build existiert. Eine Browser-Session hat ein eigenes Schlüssel- und Speicherproblem (`docs/parity.md`). Nach 1.0 Desktop. |
| Plugins / Gast-Code | Laut Roadmap erst nach getrennt abgenommener Rechtegrenze. Bei einem Maintainer bedeutet jede Plugin-API Supportlast. |
| Element-Schlüsseldatei-Import | Recovery-Key deckt den Wechsel ab. Nur auf konkrete Nachfrage. |
| Neue KI-Funktionen | KI ist bereits breit (Workspace, TL;DR, Entwurf, Transkription, `@ki`). Erst Auffindbarkeit und Datenschutzhinweis klären. |
| Neue Darstellungsoptionen | Gegenteil ist nötig (Streichliste 3). |
| Speicherwachstum-Folgen | Bleibt Randbedingung: Medien- und Personenansicht (Roadmap 6) erst nach dem Windows-Soak aus dem Audit vom 3. Dezember ausbauen. |

## 9. Offene Fragen an den Maintainer

1. **Zielgruppe:** Kleine private Gruppen (Familie/Freunde) oder technikaffine Einzelnutzer? Davon hängt ab, ob Registrierung (Roadmap 7) oder Personenseite (Roadmap 6) zuerst kommt.
2. **Update-Kanal:** Darf das Update-Manifest auf GitHub Releases liegen und die App dort beim Start nachfragen? Das ist ein neuer Netzwerkkontakt für `docs/network-connections.md`.
3. **Darstellungsumfang:** Ist der IRC-Stil verhandelbar (Streichliste 3), oder ist er für dich ein Kernmerkmal?
4. **Einstellungen:** Darf das Modal mit „Übernehmen/Abbrechen“ zugunsten von sofortigem Anwenden entfallen?
5. **Kuratierte Homeserver:** Sollen im „Konto erstellen“-Pfad konkrete Server genannt werden, und wer prüft deren Bedingungen?
