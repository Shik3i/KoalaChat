# Briefing für die Design-Überarbeitung vom 4. Dezember 2026

Ausgangslage für die Überarbeitung der Desktop-Oberfläche mit dem Design-System „KoalaChat“ in Claude. Der Rückweg in den Code folgt der [Design-Übergabe](design-handoff.md). Befunde und Prioritäten stammen aus dem [Produkt- und Interface-Audit](product-design-audit-2026-12-04.md). Dieses Briefing hält fest, was seitdem umgesetzt wurde und was die Überarbeitung lösen soll.

## Ist-Stand als Screenshots

`npm run build` und danach `npm run ui:snapshots` schreiben nach `.local/ui-snapshots/`. Die Bilder entstehen jeweils hell und dunkel, ohne Konten und ohne Netz. Für die KI-Ansichten antwortet ein lokaler Fixture-Endpunkt.

| Datei | Zeigt |
|---|---|
| `*-workspace.png`, `*-message-actions.png`, `*-context-menu.png` | Arbeitsbereich, Hover-Aktionen, Kontextmenü |
| `*-room-actions.png`, `*-confirm-dialog.png`, `*-compose.png` | Raumaktionen, Bestätigungsdialog, Unterhaltung öffnen |
| `*-settings.png`, `dark-ai-settings.png` | Einstellungen, KI-Endpunkte mit Vorlagen |
| `*-ai-panel.png` | KI-Panel rechts mit Antwort, Kontextangabe und Aktionen |
| `*-tooltip.png`, `*-empty-state.png` | Eigene Tooltips, Leerzustand mit Handlungsaufforderung |
| `dark-login*.png`, `dark-onboarding.png` | Anmeldung, Einstieg |

Die Sprachnachrichten-Ansichten (Aufnahme, Vorschau, Verlauf) speichert `test/voice-and-calls.spec.ts` als `voice-recording.png`, `voice-review.png` und `voice-timeline.png` in `test-results/`. Die Fixture-Räume der Screenshot-Pipeline sind unverschlüsselt, dort ist Aufnahme gesperrt.

## Seit dem Audit umgesetzt

| Bereich | Stand | Ort |
|---|---|---|
| Navigation | Uhr-Symbol für „Zuletzt“, Reiter „Direkt“ statt doppeltem „Unterhaltungen“ | `src/workspace.ts`, `locales/*.json` |
| KI-Panel | Seitenpanel statt Karte im Chat. Antworten bleiben privat, bis „In Entwurf“ oder „Senden“. Ziel und Menge des Kontexts stehen an jeder Antwort. | `src/assistant-panel.ts` |
| Bewegung | Auflösen und Zusammenklappen beim Löschen, Puls beim Freiwerden von „Senden“, Fokus-Glow am Composer, Platzhalter-Übergang, federnder Bestätigungsdialog mit Symbol-Pop | `src/motion.ts`, `src/style.css` (Abschnitt „Motion polish“) |
| Tooltips | Eine eigene Blase für alle `title`-Elemente, verzögert bei Hover, sofort bei Tastaturfokus | `src/tooltips.ts` |
| Leerzustände | Symbol, Erklärung, passende Aktion (Unterhaltung starten, Filter leeren, alle zeigen …) | `showSidebarEmpty` in `src/main.ts` |
| Sprachnachrichten | Eine Leiste ersetzt den Composer (Verwerfen, Live-Pegel, Zeit, Pause, Anhören, Senden). Der Player zeigt Wellenform mit Spulen, Zeit und Tempo. Die Wellenform geht als MSC1767 mit. | `src/voice-ui.ts`, `src/voice-recorder.ts` |
| Zielflächen | Aktivitätsfilter mindestens 24 px | `src/style.css` |

Bewegung respektiert immer „Bewegung reduzieren“ (System und App-Schalter). Dialoge blenden nur ein, nicht aus: Ein schließender Dialog verlässt sofort Bedienbaum und Klickfläche.

## Aufgaben für die Überarbeitung

| Priorität | Thema | Ziel | Beleg |
|---|---|---|---|
| 1 | Token-System | `--radius-sm/md/lg/pill` und `--space-1…6` einführen und alle 15 Radius-Literale sowie 29 `gap`-Werte darauf abbilden. Bewegung hat bereits `--dur-fast/med/slow`, `--ease-out/snappy/spring`. | Audit D4, `src/style.css` |
| 2 | Informationsarchitektur | Eine Chatliste mit Chips (Alle · Ungelesen · Direkt · Gruppen · Einladungen · Archiv) statt Ansichten plus Aktivitätsfilter plus weitere Ansichten | Audit S1 |
| 3 | Sendezustände | Wartet, gesendet, fehlgeschlagen mit Inline-Wiederholen direkt an der Nachricht; Zustandswechsel animiert | Audit D3 |
| 4 | Gerätevertrauen | Ein Status-Chip im Kopf statt zweier Banner; Aktion startet direkt die Bestätigung | Audit S3 |
| 5 | Zeitstempel und Dichte | Uhrzeit nur bei Hover oder in der letzten Zeile; gruppierte Nachrichten ohne wiederholte Kopfzeile | Audit D2 |
| 6 | Nachrichtenaktionen | Schwebende Leiste mit 24-px-Zielen. Die Vergrößerung allein war nicht stabil umsetzbar, siehe unten. | Audit D5 |
| 7 | Einstellungen | Sechs Seiten, eigene Seite „Benachrichtigungen“, Darstellung ohne „Übernehmen“ | Audit S2 |

## Randbedingungen

- **Barrierefreiheit:** Tastaturpfade, Fokusrückgabe, `prefers-reduced-motion`, Kontrast in beiden Themes, Zielflächen ab 24 px. Neue Animationen nur über `opacity`, `transform`, `filter` oder eine gezielte Höhenänderung.
- **Datenschutz sichtbar halten:** Klartext-Warnung, Kontextangabe im KI-Panel, „lokal“/„extern“ an Profilen und die Zustimmung je Raum und Ziel dürfen nicht hinter Menüs verschwinden.
- **Stabile DOM-Knoten:** Listen, die bei jedem Sync-Takt rendern, bauen nur bei geänderter Signatur neu auf (`AttachmentQueue`, KI-Seitenleiste, Chatliste). Bei neuen Komponenten beibehalten. Sonst gehen Fokus und Hover verloren, und Tests klicken ins Leere.
- **Bekannte Grenze:** Eine größere Mindesthöhe der Hover-Nachrichtenaktionen (`.message-action`) machte die absolut positionierte Leiste instabil. Das löst die Überarbeitung in Punkt 6 strukturell.

## Rückweg

Tokens zuerst in `src/style.css` unter `:root` für beide Themes, dann die Klassen. Icons als SVG unter `public/icons/` (24 px, Strich, `currentColor`). Danach `npm run ui:snapshots` für den Vorher-Nachher-Vergleich und `npm run verify`. Stand dieses Briefings: `npm run verify` mit 72 bestandenen und einem übersprungenen Test.
