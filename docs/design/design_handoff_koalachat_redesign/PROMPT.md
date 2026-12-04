# Startprompt für Claude Code

Kopiere den folgenden Text in Claude Code, im Wurzelordner von `shik3i/KoalaChat`. Lege diesen Ordner `design_handoff_koalachat_redesign/` vorher ins Repo (zum Beispiel unter `docs/design/`).

---

Setze das Desktop-Redesign aus `docs/design/design_handoff_koalachat_redesign/` um.

Lies zuerst `README.md` dort vollständig, dann `docs/design-overhaul-brief-2026-12-04.md` und `docs/product-design-audit-2026-12-04.md`. Öffne `KoalaChat Redesign (standalone).html` im Browser und klicke alle Artboards durch. Die HTML-Dateien sind **Design-Referenzen, kein Produktionscode**. Baue sie in der bestehenden Umgebung nach (TypeScript, `src/workspace.ts`, `src/main.ts`, `src/style.css`, `locales/*.json`) und nutze vorhandene Tokens, Icons (`public/icons/`) und Muster.

Vorgehen, in dieser Reihenfolge, jeweils ein eigener Commit:
1. **Tokens:** `--radius-sm/md/lg/pill`, `--space-1…6`, neue Farbtokens aus der README (`ok`, `okbg`, `er`, `wn`, `wnbg`, `mb`) als `light-dark()`-Paare. Vorhandene Radius- und Gap-Literale darauf abbilden.
2. **Informationsarchitektur (Aufgabe 2):** eine Chatliste mit Chips statt Ansichten, Aktivitätsfilter und weiteren Ansichten. Bestehende `data-view`-Selektoren in den Playwright-Tests anpassen.
3. **Gerätevertrauen (Aufgabe 4):** Status-Chip mit Popover statt der zwei Banner. „Jetzt bestätigen“ startet direkt den Ablauf aus `src/device-verification.ts`.
4. **Nachrichten:** Zeit und Haken in der Blase, nur neueste Nachricht oder Hover. Sendezustände (sendet, gesendet, gelesen, fehlgeschlagen mit „Erneut senden“) und Lesemarke. Stabile DOM-Knoten beachten.
5. **Composer:** Formatierleiste und „⋯“-Menü auf Basis der vorhandenen Funktionen (`#composer-options`, Markdown, Umfrage, Checkliste, Planen, Selbstlöschend).
6. **Einstellungen:** sechs Seiten, Änderungen sofort, Darstellung mit Live-Vorschau, eigene Seite „Benachrichtigungen“, Seite „Erweiterungen & KI“ nach `extensions/catalog.json`.
7. **KI-Leiste und Personenseite**, soweit der vorhandene Code die Daten liefert.
8. **Bewegung:** Tabelle in der README. Nur `opacity`/`transform`/gezielte Größenübergänge, vorhandene `--dur-*`/`--ease-*` nutzen, `prefers-reduced-motion` und App-Schalter beachten.

Randbedingungen: Zielflächen mindestens 24 px, Kontrast mindestens 4,5:1 in beiden Themes, alle Texte deutsch im „du“ (neue Schlüssel in `locales/de.json` und `en.json`), Fokusring 2 px Akzent. Datenschutzhinweise (Klartext-Warnung, KI-Kontext, „lokal/extern“) dürfen nicht hinter Menüs verschwinden. Nicht umsetzen: Fremd-Code-Erweiterungen aus Datei (nur Platzhalter).

Offene Entscheidungen, bitte vor dem Umsetzen mit mir klären: IRC-Stil und die fünf Hintergründe (laut Audit Streichkandidaten), Gruppenchat-Lesemarken.

Nach jedem Schritt: `npm run build`, `npm run ui:snapshots` für den Vorher-Nachher-Vergleich und `npm run verify`. Zeig mir die Screenshots der geänderten Ansichten, bevor du den nächsten Schritt beginnst.
