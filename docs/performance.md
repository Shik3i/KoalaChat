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
| 1.000 | 215,6 / 245,9 ms | 194,6 / 239,2 ms | 11,2 / 11,9 ms | 6 |
| 5.000 | 957,4 / 1.071,4 ms | 961,9 / 1.212,1 ms | 11,1 / 11,8 ms | 7 |

Der zweite Ausgangslauf und die Messung der virtuellen Timeline liefen direkt nacheinander. `node scripts/benchmark-timeline.mjs --check` prüft zusätzlich den Raumwechsel zu 5.000 Nachrichten unter 250 ms, den Sprung zur Bezugsnachricht, Pfeiltastennavigation und die Scrollposition nach einem weiteren Raumwechsel.

Die frühere Messung von 2.468 ms für 5.000 Nachrichten ist als historischer Referenzwert dokumentiert. Für den Vorher-Nachher-Vergleich gilt die versionierte Fixture oben. Eine separate Messung mit entschlüsseltem Megolm-Verlauf steht aus.
