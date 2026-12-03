# Design-Übergabe

So wird die Desktop-Oberfläche in Claude gestaltet und wieder in den Code übernommen.

## Quelle der Wahrheit

- Farben, Radien, Abstände und Bewegung stehen in [src/style.css](../src/style.css). Alle Farben sind als `light-dark()`-Paare unter `:root` definiert, Akzentvarianten über `data-accent`.
- Icons: Navigations- und Composer-Icons inline in [src/workspace.ts](../src/workspace.ts), Menü-Icons als Dateien unter [public/icons](../public/icons). Beide zeichnen 24-px-Striche ohne Füllung in `currentColor`.
- Bestätigungen laufen über [src/confirm-dialog.ts](../src/confirm-dialog.ts), nie über `window.confirm`.

## Design-System in Claude

Das Design-System „KoalaChat“ in Claude spiegelt diese Quellen: Tokens für das dunkle und das helle Theme, Markenhandbuch, Icons, Markenbilder und statische Komponentenvorschauen (Button, RoomListItem, SidebarNavigation, MessageBubble, ContextMenu, ConfirmDialog, Composer, SecurityBanner, TextField, JumpPill, Scrollbar). Neue Bildschirme werden als Design-Artifact auf diesem System entworfen.

Nach Änderungen an `src/style.css` oder den Icons das Design-System aktualisieren lassen. Die Werte werden dabei aus dem Code gelesen und nicht im Design-System gepflegt.

## Ist-Stand als Screenshots

```powershell
npm run build
npm run ui:snapshots
```

Das Skript startet die App gegen einen lokalen Fixture-Homeserver und legt je sieben Ansichten im dunklen und hellen Modus unter `.local/ui-snapshots/` ab: Arbeitsbereich, Nachrichtenaktionen, Kontextmenü, Raumaktionen, Bestätigungsdialog, Unterhaltung öffnen und Einstellungen. Es verlässt die Maschine nicht und braucht keine Konten.

## Zurück in den Code

1. Entwurf in Claude abstimmen.
2. Neue oder geänderte Tokens zuerst in `src/style.css` unter `:root` eintragen, beide Themes.
3. Komponenten über die bestehenden Klassen umsetzen. Neue Icons als SVG unter `public/icons/` ablegen und über `data-icon` beziehungsweise die `--i-*`-Variablen einbinden.
4. `npm run ui:snapshots` für den Vorher-Nachher-Vergleich, danach `npm run verify`.
