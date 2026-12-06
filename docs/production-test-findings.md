# Produktivtest: gesammelte Fehler und Anmerkungen

Laufendes Protokoll des Produktivtests im Alltag, begonnen am 5. Dezember 2026 mit Version 0.4.0, fortgesetzt mit 0.6.0 (Befunde ab F-32). Anders als die datierten Audits unter `docs/` wird dieses Dokument fortlaufend ergänzt: neue Befunde kommen unten dazu, der Status bestehender Einträge wird nachgezogen, Einträge werden nicht gelöscht.

Gesammelt wird alles, was im echten Betrieb auffällt — Fehler, Reibung, unklare Rückmeldungen der Oberfläche, Ideen. Bewertet und behoben wird hier nichts; die Liste ist die Eingangsstelle, die Umsetzung läuft getrennt (Issue, Branch, Audit).

## Aufbau eines Eintrags

- **ID:** fortlaufend `F-01`, `F-02`, … Eine ID wird nie neu vergeben, auch wenn ein Eintrag verworfen wird (Status `verworfen`).
- **Art:** Fehler, Reibung, Kosmetik oder Idee, bei Bedarf mit Klammerzusatz, etwa `Fehler (Layout)`.
- **Schwere:** Blocker (Nutzung unmöglich), störend (Umweg oder Datenverlust-Risiko), nervt (stört, aber Umweg vorhanden), Kosmetik. Wünsche ohne Störung tragen `—`; eine Idee, die aus echtem Ärger entsteht, trägt die Schwere des Ärgers.
- **Status:** offen, vermutet (Ursache eingegrenzt), behoben, verworfen, verschoben.
- **Beobachtung:** was tatsächlich passiert ist, mit Zeitpunkt und Gerät, wenn es hilft. Bei Wünschen tritt **Ist-Stand** an ihre Stelle, bei Befunden kann er als zweiter Punkt ergänzen, was heute existiert und was fehlt.
- **Erwartet:** was stattdessen passieren sollte.
- **Reproduktion:** Schritte, wenn bekannt; „einmalig“ ist eine gültige Angabe, bei Wünschen „entfällt“.
- **Vermutung:** optionaler Hinweis auf Code, Log oder Fremdverhalten, immer mit Beleg (`datei:zeile`, Selektor, Grep-Treffer). Keine Zusage, dass es die Ursache ist; ohne Beleg steht dort „nicht eingegrenzt“.
- **Nutzen:** nur bei Wünschen, wenn der Grund nicht schon aus der Beobachtung folgt.
- **Offene Frage:** eine Frage an Timo, die den Eintrag schärft. Wird sie beantwortet, bleibt sie stehen und bekommt einen **Nachtrag** mit Datum — nichts wird rückwirkend umgeschrieben.

## Übersicht

| ID | Datum | Bereich | Art | Schwere | Kurzfassung | Status |
| --- | --- | --- | --- | --- | --- | --- |
| F-01 | 5. Dezember 2026 | Verifizierung (gesamter Ablauf) | Fehler | Kosmetik | Der komplette Verifizierungsablauf wirkt ungestylt und flach | vermutet |
| F-02 | 5. Dezember 2026 | Verlauf | Fehler | störend | Waagerecht scrollbar, rechts etwa ein Drittel leerer Raum | behoben |
| F-03 | 5. Dezember 2026 | Seitenleiste | Reibung | nervt | Breite nicht per Ziehen änderbar, kein Einklappen | behoben |
| F-04 | 5. Dezember 2026 | Threads | Idee | nervt | Threads öffnen als schmale Spalte statt auf Chat-Ebene mit Zurück-Navigation | behoben |
| F-05 | 5. Dezember 2026 | Verlauf, Hover | Fehler | nervt | Uhrzeit erscheint beim Hovern in neuer Zeile und verschiebt den Verlauf | behoben |
| F-06 | 5. Dezember 2026 | Composer, Statusmeldungen | Reibung | nervt | Hinweise wie „Raum-Notizen gespeichert“ bleiben als Zeile unter dem Eingabefeld stehen statt als Toast zu verschwinden | vermutet |
| F-07 | 5. Dezember 2026 | Composer | Reibung | nervt | Eingabefeld im Ausgangszustand zu hoch, weil alles gleichzeitig eingeblendet ist | behoben |
| F-08 | 5. Dezember 2026 | Bot-Konten, Rendering, Threads | Idee | — | Bots kennzeichnen und je Bot eigene Einstellungen für Formatierung, Threads und Benachrichtigungen | offen |
| F-09 | 5. Dezember 2026 | Einstellungen, Anrufe | Fehler | störend | Mikrofon- und Lautsprecherauswahl zeigen nur „Standard“, keine echten Geräte | vermutet |
| F-10 | 5. Dezember 2026 | Diagnose | Idee | — | Vorhandenen Diagnose-Export um Fehlerprotokoll, Erweiterungszustand und Datei-Export erweitern | offen |
| F-11 | 5. Dezember 2026 | Desktop, Tastatur | Idee | — | Globale Tastenkürzel zum Holen des Fensters und für Schnellantwort | behoben |
| F-12 | 5. Dezember 2026 | Web-Build | Idee | — | Web-Build als installierbare PWA mit Manifest und Service Worker | offen |
| F-13 | 5. Dezember 2026 | Bot-Konten | Idee | — | Ausbleibende Antwort eines Agenten sichtbar machen | offen |
| F-14 | 5. Dezember 2026 | Suche | Idee | — | Prüfpunkt: Findet die Suche auch Thread-Antworten? | behoben |
| F-15 | 5. Dezember 2026 | Einstellungen | Reibung | störend | Einstellungsseite ohne einheitliche Richtlinie, unklare Anordnung, zu wenige Optionen | behoben |
| F-16 | 5. Dezember 2026 | Einstellungen, Töne | Idee | — | Klingel-, Nachrichten- und Benachrichtigungstöne samt Stil auswählbar machen | offen |
| F-17 | 5. Dezember 2026 | Einstellungen, Design | Fehler | nervt | „Vorlagen“ zeigt drei Kacheln, dahinter steckt nur hell/dunkel/system plus Akzent; echte Designs fehlen | behoben |
| F-18 | 5. Dezember 2026 | Einstellungen, Schriften | Reibung | nervt | Schriftauswahl ist dünn: drei Familien, keine Größe, keine Zeilenhöhe | vermutet |
| F-19 | 5. Dezember 2026 | Verlauf, Videos | Reibung | nervt | Videos zeigen getrennte Buttons statt nur das Video mit Play-Button in der Mitte | behoben |
| F-20 | 5. Dezember 2026 | Verlauf, Anhänge | Kosmetik | nervt | „Öffnen“-Button an Anhängen ist unnötiger Ballast | behoben |
| F-21 | 5. Dezember 2026 | Release, Installation | Fehler | störend | Release-ZIP enthält nur einen Ordner „.“, im Explorer nicht brauchbar; Installer fehlt | behoben |
| F-22 | 6. Dezember 2026 | Desktop, Aktualisierung | Idee | störend | Updater, der von GitHub-Releases lädt, den SHA prüft und die Anmeldung behält | behoben |
| F-23 | 6. Dezember 2026 | Verlauf, PDF | Fehler | störend | PDF anzeigen prüfen und als dauerhaften Testfall festhalten | behoben |
| F-24 | 6. Dezember 2026 | Verlauf, Links | Fehler | nervt | Linkvorschau fehlt | behoben |
| F-25 | 6. Dezember 2026 | Verlauf, Standorte | Fehler | nervt | Standortvorschau fehlt | behoben |
| F-26 | 6. Dezember 2026 | Anmeldung, Registrierung | Idee | — | Registrierung anbieten, wenn der Server sie erlaubt | behoben |
| F-27 | 6. Dezember 2026 | Anrufe, LiveKit | Idee | — | Eingerichteten LiveKit-Server erkennen oder in den Einstellungen setzen, mit Hinweisen | offen |
| F-28 | 6. Dezember 2026 | Verifizierung, QR-Code | Reibung | nervt | QR-Code aus der Zwischenablage einfügen | behoben |
| F-29 | 6. Dezember 2026 | Verlauf, Codeblöcke | Fehler | Kosmetik | Codeblock zeigt „2 Zeilen“ bei einer Zeile | behoben |
| F-30 | 6. Dezember 2026 | Verlauf, Checklisten | Fehler | nervt | Checkliste zeigt zusätzlich den Rohtext | behoben |
| F-31 | 6. Dezember 2026 | Chat, Statistik | Idee | — | Statistikseite je Chat | behoben |
| F-32 | 6. Dezember 2026 | Verlauf, Leseposition | Fehler | nervt | Streifen „Gespeicherte Leseposition“ zerschneidet den Verlauf und soll weg | vermutet |
| F-33 | 6. Dezember 2026 | Verlauf, Abstände | Fehler | Kosmetik | Abstände zwischen aufeinanderfolgenden Nachrichten sind minimal verschieden | vermutet |
| F-34 | 6. Dezember 2026 | Verlauf, Uhrzeit | Fehler | nervt | Letzte Nachricht einer Person zeigt keine Uhrzeit, obwohl sie immer sichtbar sein sollte | vermutet |

## Einträge

### F-01 — Gesamter Verifizierungsablauf wirkt ungestylt und flach

- **Datum:** 5. Dezember 2026
- **Bereich:** Geräteverifizierung, gesamter Ablauf
- **Art:** Fehler (Darstellung)
- **Schwere:** Kosmetik
- **Status:** vermutet
- **Beobachtung:** Beim Verifizieren passen die Screens nicht zum Rest der Anwendung: Karten, Rahmen und Abstände der übrigen Dialoge fehlen, die Flächen wirken flach und ungestylt. Die übrige Oberfläche ist gestylt, der Bruch fällt direkt auf.
- **Erwartet:** dieselbe Optik wie andere Dialoge und Einstellungsseiten: Kartenfläche, Rahmen, Innenabstand, Typografiestufen, Button-Stile.
- **Reproduktion:** Geräteverifizierung starten und den Ablauf durchklicken.
- **Vermutung:** `#verification-emojis` hat nur minimale Regeln (Rahmen, Rundung, Innenabstand, `src/style.css:808–811`); für den umgebenden Verifizierungsbereich scheint kein Kartenlayout zu existieren. Im laufenden Client nicht nachgeprüft.
- **Nachtrag 5. Dezember 2026:** Nicht nur die Emoji-Seite — der gesamte Ablauf ist betroffen (Zahlenvergleich, Schlüsselvergleich, Abschluss). Die frühere offene Frage „nur Emoji-Seite oder ganzer Ablauf“ ist damit beantwortet.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Dialog neu gestaltet; der Verifizierungsablauf läuft im automatischen Test durch. Das neue Aussehen wurde nicht eigens sichtgeprüft.

### F-02 — Verlauf lässt sich waagerecht scrollen, rechts bleibt ein Drittel leer

- **Datum:** 5. Dezember 2026
- **Bereich:** Verlauf, Chat-Ansicht
- **Art:** Fehler (Layout)
- **Schwere:** störend
- **Status:** behoben
- **Beobachtung:** In einem geöffneten Chat lässt sich die Ansicht seitlich verschieben. Rechts vom Inhalt erscheint dadurch etwa ein Drittel der Breite als leerer Raum.
- **Erwartet:** Der Chat scrollt ausschließlich senkrecht; waagerecht gibt es weder Überlauf noch Leerraum.
- **Reproduktion:** Chat öffnen, mit Trackpad-Geste oder Umschalt+Mausrad waagerecht scrollen.
- **Vermutung:** `#timeline` begrenzt nur `overflow-y`; die Spalte selbst (`#app:has(.sidebar) { grid-template-columns: var(--sidebar-col) minmax(0, 1fr) }`, `src/style.css:147`) beschneidet in x nicht. Welches Kindelement übersteht, ist ohne DOM-Inspektion im laufenden Client nicht eingegrenzt.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Im Labor mit 600 Zeichen ohne Leerzeichen, langer Codezeile und Tabelle gemessen: Der Verlauf ist nicht waagerecht scrollbar.

### F-03 — Seitenleiste: Breite nicht ziehbar, nicht einklappbar

- **Datum:** 5. Dezember 2026
- **Bereich:** Seitenleiste
- **Art:** Reibung
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** An der Kante der linken Leiste gibt es keinen Griff, um die Breite zu ziehen. Ein Einklappen ist ebenfalls nicht auffindbar, weder als Knopf noch per Tastenkürzel.
- **Erwartet:** Griff an der Kante für freie Breite, dazu ein sichtbarer Weg zum Ein- und Ausklappen; die eingestellte Breite bleibt über Neustarts erhalten.
- **Reproduktion:** Maus an die Kante zwischen Leiste und Chat führen und zu ziehen versuchen.
- **Vermutung:** Breite existiert bisher nur als Voreinstellung `sidebarWidth` mit den Werten `compact`, `normal`, `wide` (Einstellungen → Darstellung → „Seitenleiste“, `src/preferences.ts:37`, `src/settings.ts:143`), umgesetzt über die CSS-Variable `--sidebar-col`. Ein Zieh-Griff und ein Zustand „eingeklappt“ fehlen im Code.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Im Labor gemessen: Breite per Ziehen von 360 auf 444 px, Einklappen auf 0 und wieder Ausklappen.

### F-04 — Threads öffnen als schmale Spalte statt auf Chat-Ebene

- **Datum:** 5. Dezember 2026
- **Bereich:** Threads
- **Art:** Idee
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** Ein Thread öffnet sich als schmale Leiste rechts über dem Chat, wie bei Element. Das wird beim Lesen als unpassend empfunden: In einer schmalen Spalte scrollt man lange Threads endlos, obwohl für den Text die volle Breite zur Verfügung stünde. Das Muster von Element hat schon dort nicht gefallen; besser gefällt das von Discord, wo ein Thread auf der Chat-Ebene selbst aufgeht und man oben zurück zum Raum navigiert.
- **Erwartet:** Der Thread öffnet als eigene Ansicht auf der Chat-Ebene: er ersetzt den Raumverlauf, statt sich daneben zu quetschen. Eigene Kopfzeile mit Thread-Titel und Zurück-Navigation zum Raum, eigener Verlauf, eigene Eingabe, Teilnehmer und Thread-Info am selben Platz wie sonst die Raumkopfzeile. Zurück führt in den Raum an die vorherige Leseposition.
- **Reproduktion:** Thread einer Nachricht öffnen und darin lesen.
- **Vermutung:** Umgesetzt ist es als Overlay: `<aside id="thread-panel" class="side-panel">` (`src/workspace.ts:463`) mit `position: absolute; right: 0; width: min(21rem, 88vw)` (`src/style.css:264–280`), also rund 21 rem feste Breite. Eine Vollbild-Variante bräuchte eine eigene Ansicht innerhalb der Chat-Spalte statt des Overlays; die Datenschicht bliebe unverändert (`sendThreadReply`, `threadMessages`, `loadThreadHistory` in `src/connector.ts:239–266`).
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Threads öffnen als eigene Ansicht mit Zurück-Pfeil; automatisch getestet und sichtgeprüft. Dabei fiel auf, dass der Thread-Knopf in der Kopfzeile leer war; auch das ist korrigiert.

### F-05 — Uhrzeit erscheint beim Hovern in neuer Zeile und verschiebt den Verlauf

- **Datum:** 5. Dezember 2026
- **Bereich:** Verlauf, Hover über Nachrichten
- **Art:** Fehler (Layout)
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** Beim Überfahren einer Nachricht erscheint die Uhrzeit nicht am Rand der Sprechblase, sondern in einer eigenen neuen Zeile. Dadurch wächst die Nachricht beim Hovern und der Verlauf darunter verschiebt sich. Wirkt merkwürdig und unterbricht das Lesen. Der angezeigte Zeitwert selbst wurde nicht geprüft.
- **Erwartet:** Die Uhrzeit erscheint beim Hovern ohne Layoutsprung: am rechten unteren Rand der Nachricht, über dem Text stehend, ohne dass die Nachricht höher oder breiter wird und ohne dass etwas darunter verrutscht.
- **Reproduktion:** Zeiger über eine Nachricht führen, weg und wieder hin.
- **Vermutung:** `.message-foot` startet zusammengeklappt (`max-width: 0` bzw. `max-height: 0`, `opacity: 0`) und klappt beim Hovern auf `max-width: 320px` bzw. `max-height: 20px` mit `margin-top: 4px` auf (`src/style.css:1875–1888`). In der Block-Variante ist es `float: none; display: flex; justify-content: flex-end`, belegt also eine eigene Zeile, die beim Hovern Platz bekommt, statt über dem Text zu schweben. Wann die Block-Variante greift, entscheidet `src/timeline-item.ts:470–474`: alles, was nicht reiner Text ist (Anhänge, Umfragen, Checklisten), landet in einer eigenen Zeile.
- **Offene Frage:** Tritt es bei allen Nachrichten auf oder nur bei solchen mit Anhang, Umfrage oder Checkliste bzw. erst ab einer bestimmten Textlänge?
- **Nachtrag 5. Dezember 2026:** Antwort: „ja“.
- **Nachtrag 5. Dezember 2026:** Klarstellung: „Ja, bei allen“ — der Sprung tritt bei allen Nachrichten auf.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Im Labor gemessen: Beim Hovern ändern sich Lage und Höhe der Nachrichten nicht.

### F-06 — Statusmeldungen bleiben als Zeile unter dem Eingabefeld stehen

- **Datum:** 5. Dezember 2026
- **Bereich:** Composer, Statusmeldungen
- **Art:** Reibung
- **Schwere:** nervt
- **Status:** vermutet
- **Beobachtung:** Nach dem Speichern der Raum-Notizen steht „Raum-Notizen verschlüsselt gespeichert.“ dauerhaft als Zeile unter dem Eingabefeld und geht nicht von selbst wieder weg. Das gilt für alle solchen Hinweise: sie belegen Platz im Layout, statt kurz aufzublitzen, und bleiben stehen, bis eine andere Meldung sie ersetzt.
- **Erwartet:** Solche Rückmeldungen erscheinen als kurze Einblendung über der Oberfläche (Toast) und verschwinden nach wenigen Sekunden von selbst. Der Verlauf und das Eingabefeld behalten dabei ihre Höhe; nichts wird nach oben oder unten geschoben. Fehlerfälle bilden die Ausnahme: sie bleiben sichtbar, bis man sie wegklickt.
- **Reproduktion:** Raum-Notizen öffnen, Text eingeben, speichern.
- **Vermutung:** `status()` setzt nur `textContent` von `#send-status` (`src/main.ts:258`), einem `<div role="status">` direkt hinter dem Composer (`src/workspace.ts:421`) mit fest reservierter Höhe `min-height: 1.65rem` (`src/style.css:782`). Im Code gibt es keinen Timer, der die Meldung wieder leert.
- **Offene Frage (beantwortet, siehe Nachtrag):** Sollen auch Fehlermeldungen wie Toast verschwinden, oder nur Erfolgs- und Hinweismeldungen? Bei Fehlern wäre eine bleibende, wegklickbare Anzeige vermutlich besser.
- **Nachtrag 5. Dezember 2026:** Geklärt — Fehlermeldungen bleiben stehen, bis man sie wegklickt; Erfolgs- und Hinweismeldungen verschwinden von selbst. Toasts sollen unterschiedliche Farben je Art tragen (Erfolg, Hinweis, Fehler) und eigene Animationen für Erscheinen und Verschwinden haben.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Statusmeldungen sind Toasts; die automatischen Tests laufen durch. Das Verschwinden wurde nicht eigens gemessen.

### F-07 — Eingabefeld im Ausgangszustand zu hoch

- **Datum:** 5. Dezember 2026
- **Bereich:** Composer
- **Art:** Reibung
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** Das Eingabefeld ist ohne jede Eingabe zu hoch, weil zu viel gleichzeitig sichtbar ist: eine Formatierungsleiste mit zehn Knöpfen über dem Textfeld, ein Textfeld mit zwei Zeilen und darunter die Statuszeile. Zusammen nimmt das spürbar Höhe vom Verlauf weg.
- **Erwartet:** Eine schmale Grundform: eine Zeile Text, Anhängen, Emoji, Senden. Alles Weitere — Formatierung und was sonst nur gelegentlich gebraucht wird — hinter einem Aufklapp-Knopf, wie bei Element und anderen Chat-Clients. Beim Tippen wächst nur das Textfeld; der aufgeklappte Zustand bleibt erhalten, solange man ihn nicht zurückschaltet.
- **Reproduktion:** Chat öffnen, ohne etwas einzugeben.
- **Vermutung:** Die Formatleiste ist fester Bestandteil des Formulars (`src/workspace.ts:346–357`, zehn Knöpfe) und umbricht bei schmaler Breite zusätzlich (`flex-wrap: wrap`, `src/style.css:1948`). `#draft` startet mit `rows="2"` (`src/workspace.ts:359`) und wächst per `field-sizing: content` (`src/style.css:1395`). Dazu kommt die fest reservierte Statuszeile aus F-06 (`min-height: 1.65rem`, `src/style.css:782`), die den Block zusätzlich höher macht.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Leeres Eingabefeld ist einzeilig (rund 54 px), auch bei schmalem Fenster.

### F-08 — Bots kennzeichnen und eigene Einstellungen dafür (Wunsch)

- **Datum:** 5. Dezember 2026
- **Bereich:** Bot-Konten, Rendering, Thread-Übersicht, Benachrichtigungen
- **Art:** Idee
- **Schwere:** — (Wunsch, keine Störung)
- **Status:** offen
- **Beobachtung:** Der Client kennt heute keine Vorstellung von „Bot“. Im Quelltext kommt das Wort nicht vor. Ein Agent, der über Matrix mitschreibt, sieht aus wie ein Mensch: kein Kennzeichen, keine eigenen Einstellungen, kein eigener Umgang mit dem, was maschinelle Nachrichten ausmacht (Statusmeldungen, lange Blöcke, Edit-Kaskaden, viele Threads). Alles davon ist Handarbeit.
- **Erwartet:** Vier Bausteine, in dieser Reihenfolge sinnvoll:
  1. **Kennzeichnung.** Kontakt oder Raummitglied lässt sich als Bot markieren, lokal gespeichert — Matrix hat kein Standard-Flag dafür, andere Clients erfahren also nichts davon. Anzeige als Abzeichen in Verlauf, Mitgliederliste, Raumkopf und Thread-Kopf; optional gedämpfte Darstellung der Bot-Nachrichten. Die Markierung kann anhand von Anzeigename oder Domain vorgeschlagen werden, aber nie automatisch gesetzt.
  2. **Einstellungen je Bot.** Formatierung (Markdown wie heute / reich / reiner Text in Monospace für Log-Artiges), Nachrichtenform (Karte mit Titelzeile für Modell und Dauer; Edit-Kaskaden `m.replace` nur als Endstand; aufeinanderfolgende Statusmeldungen zusammengefasst statt als eigene Bubbles), Benachrichtigungen (Bot grundsätzlich stumm, direkte Erwähnung geht trotzdem durch).
  3. **Thread-Übersicht.** Ein Panel, das je Raum die offenen Threads mit Anzahl neuer Antworten, letzter Aktivität und Sprungmarke zeigt, ungelesene oben. Die Grundlage existiert bereits: `src/inbox.ts:1–58` sammelt Thread-Hinweise (`kind: "thread"`, `threadRootId`), es fehlt die Ansicht darüber. Hängt inhaltlich an F-04 (Thread als Vollbild statt schmaler Spalte).
  4. **Formatierung.** Heute bewusst konservativ: Markdown mit `html: false` (`src/format.ts:4`), danach DOMPurify mit fester Tag-Liste (`src/format.ts:59–70`), Links nur mit `http(s)`.
      - **Volle HTML-Unterstützung wird abgelehnt.** Laut Matrix-Spezifikation ist `formatted_body` (`org.matrix.custom.html`) auf eine empfohlene Tag-Menge begrenzt; alles darüber hinaus rendert kein anderer Client, der Fallback ist die Textfassung `body`. Beliebiges HTML in einem Raum ist zudem eine XSS-Angriffsfläche, die ein Bot-Abzeichen nicht rechtfertigt.
      - **Stattdessen Stufe „reich“ innerhalb der Spezifikation.** Dort sind zusätzlich `details`, `summary`, `div`, `sup`, `sub`, `caption`, `font` und `img` (nur `mxc://`) vorgesehen, dazu die Attribute `data-mx-color`, `data-mx-bg-color` und `data-mx-maths`. Diese fehlen in der heutigen Allowlist von KoalaChat. Damit gingen Klapp-Blöcke, Fußnoten, farbige Hervorhebungen und Formeln, ohne dass andere Clients etwas Falsches sehen.
- **Reproduktion:** entfällt (Wunsch).
- **Offene Frage (beantwortet, siehe Vorschläge unten):** Reicht als erster Schritt die Kennzeichnung samt Thread-Übersicht, mit dem Rest später? Und soll die Markierung an einer Stelle liegen, die auch andere Koala-Clients teilen können, damit sie nicht pro Gerät neu gesetzt werden muss?
- **Vorschlag zur Reihenfolge (Hermes, bestätigt 5. Dezember 2026):**
  1. **Kennzeichnung plus billige Rendering-Stufen.** Markierung lokal, Abzeichen im Verlauf; dazu die Allowlist in `src/format.ts:59–70` auf den in der Spezifikation empfohlenen Satz erweitern (Klapp-Blöcke, Fußnoten, Farben) und Bot-Benachrichtigungen auf „stumm außer bei Erwähnung“ stellen. Klein, sofort spürbar, kein Umbau am Verlauf.
  2. **Bot-Nachrichtenform.** Edit-Kaskaden nur als Endstand, Statusmeldungen zusammengefasst, optional Karte mit Modell und Dauer. Größter Eingriff in den Renderer, deshalb nicht zuerst.
  3. **Thread-Übersicht erst zusammen mit F-04.** Eine Übersicht, die in eine 21-rem-Spalte springt, wäre halbe Arbeit; die Ungelesen-Zählung je Thread braucht ohnehin lokale Lesezeitpunkte pro Thread-Wurzel, die es heute nicht gibt.
- **Vorschlag zur Ablage der Markierung (Hermes, bestätigt 5. Dezember 2026):** lokal pro Installation, im selben Einstellungsblock wie der Rest. Kein Server-Feld und kein Abgleich zwischen Geräten in der ersten Fassung: Matrix hat dafür keinen Standard, ein eigenes Profilfeld wäre für andere sichtbar, und ein Sync-Weg lohnt erst, wenn die Markierung mehr als ein Abzeichen steuert.
- **Zwei Ergänzungen, die im Wunsch fehlen:** (a) aufeinanderfolgende Bot-Nachrichten eines Laufs als Block zusammenfassen, damit lange Agenten-Antworten nicht als Kette einzelner Bubbles zerfallen; (b) „Quelltext kopieren“ bei Bot-Nachrichten, also das Markdown statt des gerenderten Texts, weil man beim Weiterverwenden fast immer die Quelle braucht.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Teilweise: Bots lassen sich markieren und haben eigene Einstellungen. Mathematik wird nur als Ersatztext gezeigt, der Modellname nur, wenn der Absender `im.koalachat.model` mitschickt, die Laufzeit wird aus Bearbeitungen abgeleitet.

### F-09 — Mikrofon- und Lautsprecherauswahl zeigen nur „Standard“

- **Datum:** 5. Dezember 2026
- **Bereich:** Einstellungen, Anrufe und Geräte
- **Art:** Fehler
- **Schwere:** störend
- **Status:** vermutet
- **Beobachtung:** In den Einstellungen für Anrufe enthalten die Auswahlfelder für Mikrofon und Lautsprecher ausschließlich den Eintrag „Standard“. Die real vorhandenen Geräte des Rechners erscheinen gar nicht, in beiden Feldern nicht.
- **Erwartet:** Liste aller vorhandenen Ein- und Ausgabegeräte mit ihren Namen, „Standard“ als erste Option, die Auswahl bleibt gespeichert, und Geräte, die während der Sitzung dazukommen, erscheinen sofort.
- **Reproduktion:** Einstellungen → Anrufe öffnen und die beiden Auswahlfelder aufklappen.
- **Vermutung:** `renderCallDevices()` verwirft jeden Eintrag ohne echte Kennung (`src/settings.ts:786` filtert auf `device.deviceId && device.deviceId !== "default"`), und `refreshCallDevices()` ruft `enumerateDevices()` auf, ohne vorher eine Medienfreigabe anzufordern (`src/settings.ts:800`). Chromium liefert ohne erteilte Freigabe nur Platzhalter mit leerer Kennung und leerem Namen — die fallen alle durch diesen Filter. Dass auch keine Ersatznamen auftauchen („Audiogerät 1“, `locales/de.json:902`), spricht dafür, dass nicht die Namen fehlen, sondern die Einträge selbst. Die Berechtigungen sind in `desktop/main.cts:210–218` erlaubt und decken `media` sowie `speaker-selection` ab; angefordert werden sie erst durch den Mikrofon-Test (`src/call-settings.ts:78`).
- **Offene Frage:** Erscheinen die Geräte, wenn du vorher „Mikrofon testen“ drückst und die Liste danach neu lädst? Das würde die Vermutung bestätigen.
- **Nachtrag 5. Dezember 2026:** Antwort: „nein“.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Gerätesuche überarbeitet. Mit echten Mikrofonen und Lautsprechern nicht geprüft.

### F-10 — Diagnose-Export ausbauen (Wunsch)

- **Datum:** 5. Dezember 2026
- **Bereich:** Diagnose, Fehlerberichte
- **Art:** Idee
- **Schwere:** — (Wunsch, keine Störung)
- **Status:** offen
- **Ist-Stand:** Ein Teil existiert schon. „Diagnose kopieren“ (`src/settings.ts:488–489`) sammelt über `platform:diagnostics` Version, Plattform, Electron, Node, Kontozahl und Tresordateien (`desktop/main.cts:1104–1112`) und ergänzt Matrix-Zustand wie Sync-Status, Raumzahlen und Krypto-Flags (`src/matrix.ts:526–552`). Ergebnis geht in die Zwischenablage.
- **Erwartet:** Ausbauen statt neu bauen: ein Ringpuffer der letzten Warnungen und Fehler ohne Nachrichteninhalte, Zustand der Erweiterungen (Whisper, OCR, geladene Modelle), erkannte Audio-Geräte und die Dauer des letzten Syncs. Dazu ein Export als Datei mit Zeitstempel und ein Weg dorthin, wenn gerade etwas schiefgeht — nicht nur über die Einstellungen.
- **Nutzen:** Jeder Fehlerbericht im Produktivtest wird nachvollziehbar, ohne dass jemand im Profilordner sucht.
- **Reproduktion:** entfällt (Wunsch).
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Diagnose-Export erweitert. Nicht eigens getestet.

### F-11 — Globale Tastenkürzel (Wunsch)

- **Datum:** 5. Dezember 2026
- **Bereich:** Desktop, Tastatur
- **Art:** Idee
- **Schwere:** — (Wunsch, keine Störung)
- **Status:** behoben
- **Ist-Stand:** `globalShortcut` kommt im Quelltext nicht vor. Die App startet aber mit `closeToTray: true` als Standard (`src/preferences.ts:101`), läuft also im Hintergrund, ohne einen Weg, sie per Tastenkürzel zu holen.
- **Erwartet:** Ein globales Kürzel zum Holen und Fokussieren des Fensters (mit Sprung zur letzten ungelesenen Erwähnung) und ein zweites für eine kurze Antwort direkt auf die letzte Erwähnung, ohne Fensterwechsel. Belegung in den Einstellungen änderbar, Vorgabe konfliktfrei.
- **Nutzen:** Der größte Alltagsunterschied für einen Client, der ohnehin dauerhaft läuft.
- **Reproduktion:** entfällt (Wunsch).
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Schnellantwort automatisch getestet; die Registrierung der Tastenkürzel beim Betriebssystem wurde dabei nachgestellt.

### F-12 — Web-Build als installierbare PWA (Wunsch)

- **Datum:** 5. Dezember 2026
- **Bereich:** Web-Build
- **Art:** Idee
- **Schwere:** — (Wunsch, keine Störung)
- **Status:** offen
- **Ist-Stand:** `npm run build:web`, `vite build` und `Dockerfile.web` existieren. Weder Manifest noch Service Worker sind im Projekt vorhanden (in `public/`, `index.html` und `src/` nicht auffindbar), der Web-Build lässt sich also nicht installieren und bekommt keinen Push.
- **Erwartet:** Manifest mit Namen, Symbolen und Startparametern, ein Service Worker für Offline-Hülle und Push, Installation aus dem Browser heraus. Damit läuft dieselbe Alpha auf dem Handy, ohne auf einen Windows-Build zu warten.
- **Reproduktion:** entfällt (Wunsch).
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Teilweise: Manifest, Service Worker und Symbole sind angelegt. Installation im Browser und echte Push-Zustellung mit Gateway nicht geprüft.

### F-13 — Ausbleibende Antwort eines Agenten sichtbar machen (Wunsch)

- **Datum:** 5. Dezember 2026
- **Bereich:** Bot-Konten, Verlauf
- **Art:** Idee
- **Schwere:** — (Wunsch, keine Störung)
- **Status:** offen
- **Ist-Stand:** Nichts verfolgt, ob auf eine Nachricht überhaupt geantwortet wurde. Fällt ein Agent aus, merkt man es erst daran, dass nichts kommt.
- **Erwartet:** In einem als Bot markierten Chat ein Zustand „keine Reaktion seit n Minuten“, sichtbar am Raumkopf und in der Raumliste, dazu ein Hinweis, ob die eigene Nachricht zugestellt wurde. Baut auf F-08 auf, weil es die Kennzeichnung braucht, um zu wissen, wer ein Bot ist.
- **Reproduktion:** entfällt (Wunsch).
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Hinweis bei ausbleibender Antwort eingebaut. Nicht eigens getestet.

### F-14 — Prüfpunkt: Findet die Suche auch Thread-Antworten? (Wunsch, offen zu prüfen)

- **Datum:** 5. Dezember 2026
- **Bereich:** Suche
- **Art:** Idee
- **Schwere:** — (kein Befund, offener Prüfpunkt)
- **Status:** behoben
- **Ist-Stand:** In `src/main.ts` findet sich kein Hinweis darauf, dass Antworten aus Threads in die Suchergebnisse eingehen. Das ist kein Befund, sondern eine Lücke im Wissen.
- **Erwartet:** Beim Testen einen Begriff suchen, der ausschließlich in einer Thread-Antwort vorkommt. Je nach Ergebnis wird daraus ein Fehler oder ein Wunsch mit Trefferliste über Räume hinweg.
- **Reproduktion:** Thread mit eindeutigem Begriff anlegen, in der Suche danach suchen.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Prüfergebnis: Vorher fand die Suche Thread-Antworten nicht. Jetzt findet sie sie, ein Treffer öffnet den Thread; automatisch getestet.

### F-15 — Einstellungsseite: keine einheitliche Richtlinie, unklare Anordnung, zu wenig Optionen

- **Datum:** 5. Dezember 2026
- **Bereich:** Einstellungen
- **Art:** Reibung
- **Schwere:** störend
- **Status:** behoben
- **Beobachtung:** Die gesamte Einstellungsseite hat erheblichen Verbesserungsbedarf: sie sieht nicht gut aus, folgt keiner einheitlichen Designrichtlinie, und Anordnung und logische Übersicht sind schwach. Gleichzeitig gibt es zu wenige Einstellungen — vieles, was man in einem Chat-Client erwartet, fehlt ganz.
- **Ist-Stand:** Sechs Seiten (Konto, Darstellung, Verhalten, Anrufe, Erweiterungen, Sicherheit) mit rund fünfzig Feldern in `src/preferences.ts:18–71`. Was nachweislich fehlt: UI-Maßstab/Zoom (kein `zoomFactor` im Code), Zeit- und Datumsformat (die Anzeige folgt der Systemsprache, kein Schalter), Rechtschreibprüfung an/aus für den Composer, Ton-Auswahl (nur `callRing` als Schalter und `notificationSound` plus Lautstärke), Speicherbelegung und Cache-Leeren je Raum.
- **Erwartet:** Zwei Dinge zusammen, nicht getrennt:
  1. **Eine Richtlinie für die Seite.** Feste Seitenleiste mit Gruppen und einer Suche über alle Einstellungen. Ein einheitlicher Feldaufbau: Bezeichnung links, Steuerung rechts, Hilfetext darunter, gleiche Abschnittsüberschriften, gleiche Abstände, gleiche Zustände für „geändert“ und „ungespeichert“. Ein Speicherverhalten, das überall gleich ist — entweder sofort wirksam oder überall mit Speichern-Knopf, nicht gemischt. Dazu Rückgängig für versehentliche Änderungen.
  2. **Mehr Optionen.** Zoom/Textgröße der Oberfläche, Zeit- und Datumsformat, Rechtschreibprüfung, Speicherbelegung mit Aufräumen je Raum, Vorgaben je Raum (Stummschaltung mit Dauer, Ton aus, Erwähnungen durchlassen), Standardverhalten für neue Räume.
- **Reproduktion:** Einstellungen öffnen und die sechs Seiten durchgehen.
- **Offene Frage:** Soll die Seite künftig als Dialog bleiben oder ein eigener Vollbildbereich werden? Bei der Zahl an Optionen, die dazukommen, spricht vieles für den Vollbildbereich.
- **Nachtrag 5. Dezember 2026:** Antwort: „Vollbild, aber es ist jetzt auch quasi Vollbild, weil es als Vollbild-Dialog gehandhabt wird von der Größe.“
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Einstellungen als Vollbild mit gruppierter Navigation und Suche; Seiten sichtgeprüft, gequetschte Felder unter Darstellung und Benachrichtigungen korrigiert.

### F-16 — Klingel-, Nachrichten- und Benachrichtigungstöne auswählbar machen (Wunsch)

- **Datum:** 5. Dezember 2026
- **Bereich:** Einstellungen, Töne und Benachrichtigungen
- **Art:** Idee
- **Schwere:** — (Wunsch, keine Störung)
- **Status:** offen
- **Ist-Stand:** Töne kennen heute nur an/aus. `callRing` ist ein Schalter (`src/preferences.ts:23`), `notificationSound` ebenfalls, dazu eine Lautstärke (`src/preferences.ts:49–50`). Der Anrufton wird im Code erzeugt statt gewählt (`src/call-settings.ts:3–8`), eine Auswahl an Klängen gibt es nicht, und alle Ereignisarten klingen gleich.
- **Erwartet:** Auswahl je Ereignisart: eingehender Anruf, Nachricht, Erwähnung, Anruf beendet, Fehler. Je Eintrag eine Vorschau und ein eigener Regler. Dazu ein Benachrichtigungsstil je Ereignisart: still, nur Abzeichen, Einblendung, Einblendung mit Ton, mit Vorschau des Inhalts. Ruhezeiten sollen das übersteuern und Ausnahmen für Erwähnungen kennen. Eigene Tondateien wären die Kür; eine mitgelieferte Auswahl reicht für den Anfang.
- **Reproduktion:** entfällt (Wunsch).
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Töne und Stile sind auswählbar. Nicht mit hörbarer Ausgabe geprüft.

### F-17 — „Vorlagen“ zeigt drei Kacheln, dahinter steckt nur hell/dunkel/system

- **Datum:** 5. Dezember 2026
- **Bereich:** Einstellungen, Darstellung
- **Art:** Fehler (irreführend)
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** Unter „Vorlagen“ stehen drei Kacheln mit Farbpunkten, die wie drei eigenständige Designs aussehen. Tatsächlich sind es nur hell, dunkel und system, jeweils mit einer anderen Akzentfarbe — die Kacheln versprechen mehr, als dahinter steckt. Echte Design-Vorlagen und brauchbare Farbpaletten fehlen.
- **Erwartet:** Hell, dunkel und system als eigene Achse, nicht als Vorlage. Vorlagen darunter als echte, vollständige Paletten mit Vorschau: Flächenfarben, Textfarben, Akzent, Rundung und Dichte in einem Bild. Dazu kuratierte Akzentpaletten neben dem freien Farbwähler, mit Warnung, wenn der Kontrast nicht reicht.
- **Reproduktion:** Einstellungen → Darstellung → Vorlagen ansehen und die drei Kacheln ausprobieren.
- **Vermutung:** Belegt in `src/settings.ts:555–559`: `night` ist nichts weiter als `defaultAppearance`, `paper` setzt `mode: "light"` mit Akzent blau, `native` setzt `mode: "system"` mit Akzent mint. Drei Einträge, zwei Achsen. Freie Farben gibt es bereits einzeln (`customAccent`, `customBg`, `customOwnBubble`, `customOtherBubble`), und Theme-Packs lassen sich als JSON importieren und exportieren (`src/theme-engine.ts`) — mitgeliefert wird aber kein einziges Pack. `customCssVars` ist ein Rohtextfeld für Variablen und damit kein Ersatz für eine Vorlage.
- **Offene Frage:** Sollen Vorlagen farbige Paletten bleiben oder ganze Packs mit Rundung, Dichte und Schrift umfassen?
- **Nachtrag 5. Dezember 2026:** Antwort: „Sowohl als auch.“
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Design-Pakete und Farbpaletten sind vorhanden; sichtgeprüft.

### F-18 — Schriftauswahl ist zu dünn

- **Datum:** 5. Dezember 2026
- **Bereich:** Einstellungen, Schriften
- **Art:** Reibung
- **Schwere:** nervt
- **Status:** vermutet
- **Beobachtung:** Die Schriftauswahl beschränkt sich auf wenige feste Möglichkeiten, ohne Größe und ohne Zeilenhöhe. Für einen Client, den man stundenlang liest, ist das zu wenig.
- **Erwartet:** Getrennte Größe für Oberfläche und Nachrichten, Zeilenhöhe für den Verlauf, mehr Familien einschließlich der Systemschrift, eigene Größe für Code-Blöcke und eine Vorschau, die die Änderung sofort zeigt.
- **Reproduktion:** Einstellungen → Darstellung → Schriftauswahl ansehen.
- **Vermutung:** Drei Familien für die Oberfläche (`default`, `mono`, `rounded`, `src/preferences.ts:14`) und vier für Code (`mono-system`, `cascadia`, `fira`, `jetbrains`, `src/preferences.ts:15`). Mitgeliefert ist nur Inter als WOFF2 (`src/style.css:2–6`), alles andere hängt davon ab, was auf dem Rechner installiert ist. Größe und Zeilenhöhe kommen in den Einstellungen nicht vor.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Weitere Schriften, Größe und Zeilenhöhe sind eingebaut. Die Wirkung wurde nicht einzeln sichtgeprüft.

### F-19 — Videos mit getrennten Buttons statt Vorschau mit Play-Button

- **Datum:** 5. Dezember 2026
- **Bereich:** Verlauf, Video-Anhänge
- **Art:** Reibung
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** „Was mir zusätzlich auch nicht gefällt bei Videos: Video-Datei und Öffnen sind getrennte Buttons.“
- **Erwartet:** „Es soll einfach wie bei Bildern nur das Video da sein, mit einem Play-Button in der Mitte, so wie es Discord tut, so wie es jeder moderne Chat tut.“
- **Reproduktion:** Ein Video in einen Chat senden und die Nachricht im Verlauf ansehen.
- **Vermutung:** Im Stand `6e144a3` baut `src/timeline-item.ts:364–398` eine Karte mit dem Textbutton `timeline.playVideo`, und `src/timeline-item.ts:399–407` hängt bei Videos zusätzlich den Button `.attachment-open` an, weil die Bedingung nur Audio und Bildvorschau ausnimmt.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Das Video ist selbst die Nachricht, mit Play-Knopf in der Mitte; automatisch getestet.

### F-20 — „Öffnen“-Button an Anhängen

- **Datum:** 5. Dezember 2026
- **Bereich:** Verlauf, Datei-Anhänge
- **Art:** Kosmetik
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** „Da ist immer noch ein Öffnen-Button, die sollten generell weg, das ist totales Antipattern, was sich hier eingeschlichen hat!“ Screenshot: Nachricht mit dem Text `morgen.txt` und darunter einem Button „Öffnen: morgen.txt“.
- **Erwartet:** „Das ist nicht modern und elegant und minimalistisch mit so viel unnützem Kram immer.“
- **Reproduktion:** Eine Datei in einen Chat senden und die Nachricht ansehen.
- **Vermutung:** Im Stand `6e144a3` hängt `src/timeline-item.ts:399–407` den Button `.attachment-open` an, darüber steht der Dateiname als Nachrichtentext.
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Die getrennten „Öffnen“-Knöpfe sind entfernt, die Karte selbst öffnet.

### F-21 — Release-ZIP unbrauchbar, Installer fehlt

- **Datum:** 5. Dezember 2026
- **Bereich:** Release, Installation unter Windows
- **Art:** Fehler
- **Schwere:** störend
- **Status:** behoben
- **Beobachtung:** „Die .zip, die wir unter Releases anbieten, ist Mist: da ist nur ein Ordner drin, der ‚.‘ heißt, der wird standardmäßig gar nicht angezeigt vom Windows Explorer, nur mit 7-Zip geht es, das zu entpacken.“
- **Erwartet:** „Als nächstes dann bitte einen Installer. … Das muss unbedingt optimiert und vereinfacht werden.“
- **Reproduktion:** ZIP aus den Releases laden und im Windows Explorer öffnen.
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Installer und flach gepacktes ZIP; Installation und Aktualisierung still durchgespielt. Die Oberfläche des Installers wurde nicht bedient, er ist nicht signiert (SmartScreen).

### F-22 — Updater, der von GitHub-Releases lädt, den SHA prüft und die Anmeldung behält

- **Datum:** 6. Dezember 2026
- **Bereich:** Desktop, Aktualisierung
- **Art:** Idee
- **Schwere:** störend
- **Status:** behoben
- **Beobachtung:** „Ein Updater wäre auch gut und wichtig, der kann ja einfach von GitHub Releases runterladen und SHA-Prüfung machen etc. pp. Aber es kann nicht sein, dass Leute selbst immer alles ersetzen müssen.“
- **Erwartet:** „Das Updaten mit Login behalten usw. sollte direkt jetzt angegangen werden.“
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Signiertes Manifest und SHA-512; mit lokal signiertem Test-Release durchgespielt, das Profil blieb erhalten. Wer 0.4.0 nutzt, muss einmal den neuen Installer ausführen.

### F-23 — PDF anzeigen prüfen und als dauerhaften Testfall festhalten

- **Datum:** 6. Dezember 2026
- **Bereich:** Verlauf, PDF
- **Art:** Fehler
- **Schwere:** störend
- **Status:** behoben
- **Beobachtung:** „Teste auch, wie PDFs angezeigt werden, und mache das zu einem Testfall, der immer läuft.“
- **Erwartet:** „Dass eine PDF verschickt wird, angeschaut wird in der App usw.“
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. PDF-Ansicht in der App (PDF.js) und `test/pdf-attachments.spec.ts` gegen den Labor-Server.

### F-24 — Linkvorschau fehlt

- **Datum:** 6. Dezember 2026
- **Bereich:** Verlauf, Links
- **Art:** Fehler
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** „Es fehlen auch weiterhin Linkvorschau …“ Später: „Linkvorschau und Kartenvorschau sind einfach nur rote einfarbige Vierecke.“
- **Erwartet:** Eine Vorschau unter der Nachricht.
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Vorschau über den Homeserver, abschaltbar. Die roten Vierecke waren das einfarbige Platzhalterbild des Tests; die Testbilder sind jetzt gezeichnet. Gegen eine echte Webseite über deinen Homeserver nicht geprüft.

### F-25 — Standortvorschau fehlt

- **Datum:** 6. Dezember 2026
- **Bereich:** Verlauf, Standorte
- **Art:** Fehler
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** „… und bei Standorten eine Standortvorschau.“ Zu den roten Vierecken siehe F-24.
- **Erwartet:** Eine Karte in der Nachricht.
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Kartenausschnitt von OpenStreetMap, abschaltbar. Im Test werden die Kacheln nachgestellt; echte Kacheln wurden nicht geladen.

### F-26 — Registrierung anbieten, wenn der Server sie erlaubt

- **Datum:** 6. Dezember 2026
- **Bereich:** Anmeldung, Registrierung
- **Art:** Idee
- **Schwere:** —
- **Status:** behoben
- **Beobachtung:** „Wenn Registrierung erlaubt ist auf dem Server, vielleicht auch einen Registrierungs-Button einblenden.“
- **Erwartet:** „Plus Userflow, der einen dadurch führt.“
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Nur Desktop; automatisch gegen den Labor-Server getestet. Der Weg über OAuth-Server wurde nicht gegen einen echten Dienst geprüft.

### F-27 — Eingerichteten LiveKit-Server erkennen oder in den Einstellungen setzen, mit Hinweisen

- **Datum:** 6. Dezember 2026
- **Bereich:** Anrufe, LiveKit
- **Art:** Idee
- **Schwere:** —
- **Status:** offen
- **Beobachtung:** „Du hast mal gesagt, es fehlt für den Voice-Chat noch ein LiveKit, das hat mein Kumpel da jetzt eingerichtet.“ Genannte Adresse: `livekit.gozdzik.online`.
- **Erwartet:** „Kann man das dann irgendwie discovern oder einstellbar machen über die Settings, mit Hinweis und allem?“
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. App-Teil umgesetzt und gegen das MatrixRTC-Labor getestet: Erkennung über Homeserver und `.well-known`, eigener Eintrag mit Prüfknopf. Unter der genannten Adresse antwortet der LiveKit-Server; ein Token-Dienst (lk-jwt-service) wurde unter den probierten Pfaden nicht gefunden.

### F-28 — QR-Code aus der Zwischenablage einfügen

- **Datum:** 6. Dezember 2026
- **Bereich:** Verifizierung, QR-Code
- **Art:** Reibung
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** „QR-Code soll auch aus der Zwischenablage einfügbar sein zum Verifizieren des Geräts.“
- **Erwartet:** „Wenn man mit Snipping Tool einfach einen Screenshot des QR-Codes macht und diesen direkt einfügen will, ohne ihn erst zu speichern.“
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Eigener Knopf zusätzlich zu Strg+V; automatisch getestet mit nachgestellter Zwischenablage.

### F-29 — Codeblock zeigt „2 Zeilen“ bei einer Zeile

- **Datum:** 6. Dezember 2026
- **Bereich:** Verlauf, Codeblöcke
- **Art:** Fehler
- **Schwere:** Kosmetik
- **Status:** behoben
- **Beobachtung:** „Da steht 2 Zeilen, es ist aber nur eine Zeile.“
- **Erwartet:** Die richtige Zeilenzahl.
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Automatisch getestet.

### F-30 — Checkliste zeigt zusätzlich den Rohtext

- **Datum:** 6. Dezember 2026
- **Bereich:** Verlauf, Checklisten
- **Art:** Fehler
- **Schwere:** nervt
- **Status:** behoben
- **Beobachtung:** „Er zeigt dort auch den Klartext noch an statt nur das Formatierte, das ist auch falsch.“
- **Erwartet:** Nur die formatierte Liste.
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Der Ersatztext bleibt für andere Clients in der Nachricht, wird hier aber nicht mehr angezeigt; automatisch getestet.

### F-31 — Statistikseite je Chat

- **Datum:** 6. Dezember 2026
- **Bereich:** Chat, Statistik
- **Art:** Idee
- **Schwere:** —
- **Status:** behoben
- **Beobachtung:** „Raumstatistiken wären auch cool: wer wie viele Nachrichten geschrieben hat, wer wie oft eine Konversation angefangen hat, wer am meisten Bilder, Links geschickt hat, welche Wochentage und Uhrzeiten am meisten Nachrichten hatten.“
- **Erwartet:** „Eine volle Statistikseite, die man öffnen kann, wenn man auf einem Chat ist … alles tracken, worauf man einfach Zugriff hat.“
- **Reproduktion:** entfällt
- **Vermutung:** nicht eingegrenzt
- **Nachtrag 6. Dezember 2026:** Umgesetzt für Release 0.5.0. Über das Raummenü „Statistik“; Berechnung nur auf dem Gerät aus geladenen Nachrichten, „Ganzen Verlauf laden“ holt den Rest. Automatisch getestet.

### F-32 — Streifen „Gespeicherte Leseposition“ zerschneidet den Verlauf

- **Datum:** 6. Dezember 2026
- **Bereich:** Verlauf, Leseposition
- **Art:** Fehler
- **Schwere:** nervt
- **Status:** vermutet
- **Beobachtung:** „Und zwar dieses gespeicherte leseposition, was das fürn quatsch dieser streifen, das soll weg.“ Ein Streifen über die volle Breite des Verlaufs, in der Mitte unterbrochen von der Beschriftung „Gespeicherte Leseposition“, zerteilt den Verlauf an einer Stelle, an der man gerade nicht liest.
- **Erwartet:** Kein durchgehender Streifen. Entweder gar keine Markierung, oder ein dezenter Hinweis am Rand, der den Verlauf nicht zerschneidet.
- **Reproduktion:** Raum öffnen, in dem auf einem anderen Gerät weiter oben gelesen wurde, damit die Marke gezeichnet wird.
- **Vermutung:** Das Element `.read-position` wird beim Aufbau der Zeile eingehängt, sobald die Nachricht die gespeicherte Leseposition ist (`src/virtual-timeline.ts:218`, Einbau `:244–274`). Die Optik kommt allein aus `src/style.css:777–778`: ein Flex-Container mit zwei Pseudoelementen, `flex: 1`, `height: 1px`, `background: var(--line)` — daher die Linie über die ganze Breite. Die Beschriftung steht in `locales/de.json:457` (`savedReadPosition`).
- **Offene Frage:** Ganz weglassen, oder nur einen schmalen Marker am linken Rand lassen, damit man die Stelle noch findet?

### F-33 — Abstände zwischen aufeinanderfolgenden Nachrichten sind minimal verschieden

- **Datum:** 6. Dezember 2026
- **Bereich:** Verlauf, Abstände
- **Art:** Fehler
- **Schwere:** Kosmetik
- **Status:** vermutet
- **Beobachtung:** „wieso sind die abstöände zwischen seinen bildern jedes mal minimal anders, wtf?“ Drei Bilder hintereinander vom selben Absender, die Lücken dazwischen unterscheiden sich jedes Mal um ein bis zwei Pixel.
- **Erwartet:** Gleiche Lücken, unabhängig davon, wie hoch der Inhalt einer Nachricht ist.
- **Reproduktion:** Mehrere Bilder kurz hintereinander in einem Raum senden und den Verlauf ansehen.
- **Vermutung:** Der Abstand ist als Bruchteil definiert: `margin: 0 auto calc(.62rem * var(--density)) 0` (`src/style.css:751`), bei 16 px Grundschrift also 9,92 px, bei kompakter Dichte 7,14 px — in keinem Fall eine ganze Pixelzahl. Auf einem Windows-Bildschirm mit 125 oder 150 Prozent Skalierung liegt jede Lücke auf einem anderen Bruchteil eines Gerätepixels und wird mal auf-, mal abgerundet. Zwei weitere Regeln erzeugen ebenfalls ungleiche Abstände, falls sie greifen: gruppierte Nachrichten ziehen 0,26 rem ab (`src/style.css:772–773`, 4,16 px), und Nachrichten mit Lesebestätigung bekommen 28 px (`src/style.css:2296`). Für die gezeigten Bilder trifft nach Aktenlage keine der beiden zu — bewiesen ist die Rundung damit aber nicht, dazu müsste man die Höhen im laufenden Client messen.
- **Offene Frage:** Sind es ein bis zwei Pixel oder fällt es deutlicher auf?

### F-34 — Letzte Nachricht einer Person zeigt keine Uhrzeit

- **Datum:** 6. Dezember 2026
- **Bereich:** Verlauf, Uhrzeit
- **Art:** Fehler
- **Schwere:** nervt
- **Status:** vermutet
- **Beobachtung:** „die uhrzeit einer anchricht wird net angezeigt der eltzten, obwohl die eltzte nachricht kjeder person IMMER ne uhrzeit eingeblendet haben sollte.“ In einem Verlauf mit drei Nachrichten derselben Person ist an keiner der drei eine Uhrzeit zu sehen.
- **Erwartet:** Die jeweils letzte Nachricht einer Person zeigt ihre Uhrzeit dauerhaft, wie in Telegram und Discord. Alle übrigen zeigen sie beim Überfahren mit der Maus.
- **Reproduktion:** Zwei Nachrichten derselben Person senden lassen, ohne dass danach jemand anderes schreibt.
- **Vermutung:** Die Zeit hängt bereits an jeder Nachricht (`src/timeline-item.ts:473–478`), versteckt wird sie ausschließlich per CSS: `opacity: 0` (`src/style.css:2253–2257`), sichtbar bei `:hover`, `:focus-within` und für `#timeline .timeline-row.newest > article` (`src/style.css:2259–2260`). Die letzte Bedingung meint nur die global neueste Zeile des Verlaufs, nicht das Ende einer Absendergruppe. Die dafür nötige Kennzeichnung existiert schon: `article.grouped` wird nach Absender und 180 Sekunden Abstand gesetzt (`src/virtual-timeline.ts:213–215`), aber nicht für die Sichtbarkeit der Zeit genutzt.

<!-- Neuer Eintrag als Kopie dieses Blocks, ID hochzählen, Übersicht oben ergänzen.

### F-35 — Kurzfassung in einer Zeile

- **Datum:**
- **Bereich:**
- **Art:** Fehler
- **Schwere:**
- **Status:** offen
- **Beobachtung:**
- **Erwartet:**
- **Reproduktion:**
- **Vermutung:**

-->
