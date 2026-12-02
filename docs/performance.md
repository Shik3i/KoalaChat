# Timeline-Messung

Gemessen unter Windows `10.0.26200` auf einem AMD Ryzen 7 7800X3D mit Node `24.22.3` und Electron `45.5.0`.

```powershell
npm.cmd run build
node scripts/benchmark-timeline.mjs
```

Das Skript öffnet den gebauten Desktop-Client mit einem frischen Testprofil. Eine lokale Matrix-Sync-Fixture lädt drei Räume mit 100, 1.000 und 5.000 Textnachrichten. Nachrichtenlänge und HTML-Blöcke variieren deterministisch. Jeder Durchlauf wechselt aus einem leeren Raum zum Zielraum und misst von der Auswahl bis zum zweiten `requestAnimationFrame`. Je Raum gibt es einen Aufwärmlauf und acht Messwerte. Die Ausgabe enthält Median, p95 nach der Rangmethode, die Anzahl gerenderter Nachrichten und Rohwerte. Rohdaten bleiben in `.local/bench/`.

| Geladene Nachrichten | Erster Ausgangsmedian / p95 | Zweiter Ausgangsmedian / p95 | Virtuelle Timeline Median / p95 | Gerenderte Nachrichten nach der Änderung |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 33,3 / 38,9 ms | 22,5 / 27,2 ms | 27,8 / 28,0 ms | 100 |
| 1.000 | 215,6 / 245,9 ms | 194,7 / 239,2 ms | 11,2 / 11,9 ms | 6 |
| 5.000 | 957,4 / 1.071,4 ms | 961,9 / 1.212,1 ms | 11,1 / 11,8 ms | 7 |

Der zweite Ausgangslauf und die Messung der virtuellen Timeline liefen direkt nacheinander. `node scripts/benchmark-timeline.mjs --check` prüft zusätzlich den Raumwechsel zu 5.000 Nachrichten unter 250 ms, den Sprung zur Bezugsnachricht, Pfeiltastennavigation und die Scrollposition nach einem weiteren Raumwechsel.

Die frühere Messung von 2.468 ms für 5.000 Nachrichten ist als historischer Referenzwert dokumentiert. Für den Vorher-Nachher-Vergleich gilt die versionierte Fixture oben.

## Verschlüsselter Verlauf

```powershell
node scripts/benchmark-encrypted-timeline.mjs
```

Im laufenden Synapse-Labor richtet ein separates SDK-Gerät eine Geräteidentität und ein Raumschlüsselbackup ein. Ein frisches Electron-Profil stellt die Identität wieder her und entschlüsselt zuerst eine über Synapse zugestellte Nachricht. Das SDK erzeugt danach 5.000 weitere Megolm-Events, die das Testrelay in eine Sync-Antwort einfügt. Für jeden gemessenen Raumwechsel prüft das Skript den Klartext des letzten Events.

Nach dem Aufwärmlauf lagen acht Raumwechsel bei **11,1 ms Median** und **12,5 ms p95**. Die Reihe misst den Wechsel nach dem Laden und Entschlüsseln. Einrichtung, Schlüsseltransport und anfängliche Entschlüsselung liegen außerhalb der Messstrecke.

## Suche, Anhangstresor und Offline-Start

```powershell
node scripts/benchmark-timeline.mjs --profile
```

| Strecke | Median | p95 |
| --- | ---: | ---: |
| Lokale Suche über 6.100 geladene Nachrichten bis zum zweiten Frame | 16,4 ms | 20,3 ms |
| 5-MiB-Anhang über Electron-IPC in den verschlüsselten Tresor schreiben | 23,7 ms | 35,2 ms |
| 5-MiB-Anhang aus dem Tresor lesen | 20,9 ms | 22,7 ms |
| Gespeicherten Offline-Cache über Electron-IPC lesen | 0,45 ms | 0,70 ms |

Der verschlüsselte Timeline-Cache belegte 54.729 Byte. Ein Offline-Neustart vom Prozessstart bis zur sichtbaren Cache-Anzeige dauerte 670,5 ms.

## Aktuelle Audit-Messung (2. Dezember 2026, mit Code-Splitting, LLM-Workspace & Motion-System)

Gemessen nach Einführung von `vite.config.ts` Vendor-Code-Splitting (`index` Main-Bundle **299,56 kB / 88,26 kB gzip**, `image-editor` lazy `3,38 kB`), memoisiertem Keyword-Matching und dem 2026-`@starting-style`-Motion-System:

| Messstrecke | Median | p95 | Gerenderte Zeilen / Größe |
| --- | ---: | ---: | --- |
| Raumwechsel 100 Nachrichten (`--check` / `--profile`) | 41,15 ms / 45,00 ms | 57,80 ms / 49,50 ms | 100 |
| Raumwechsel 1.000 Nachrichten (`--check` / `--profile`) | 22,55 ms / 24,85 ms | 31,00 ms / 30,60 ms | 6 |
| Raumwechsel 5.000 Nachrichten (`--check` / `--profile`) | **23,20 ms / 22,15 ms** | 24,70 ms / 29,50 ms | 7 |
| Synapse-Labor 5.000 E2EE Megolm-Events (`benchmark-encrypted-timeline.mjs`) | **33,55 ms** | 59,80 ms | — |
| Lokale Suche über 6.100 Nachrichten (`--profile`) | 17,20 ms | 20,60 ms | — |
| 5-MiB-Anhang in Tresor schreiben / lesen (`--profile`) | 45,10 ms / 23,05 ms | 53,50 ms / 26,40 ms | — |
| Gespeicherter Offline-Cache lesen (`--profile`) | **0,50 ms** | 8,40 ms | 58.261 Byte (Start: 837,8 ms) |
