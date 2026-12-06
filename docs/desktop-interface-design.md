# KoalaChat Desktop – schlanke Standardansicht

## Interaktionsmodell

1. **Direkt sichtbar** sind Navigation, Schreiben, Senden, Anhängen, Aufnahme und der aktuelle Sicherheitsstatus. Anruf und Betreten bleiben im Chatkopf, wenn verfügbar. Sichtbare Warnungen erklären weiterhin, warum ein Chat gesperrt oder unverschlüsselt ist.
2. **Kontextbezogene Optionen** erscheinen dort, wo sie wirken. Chatoptionen enthalten Medien, Notizen und Raumverwaltung. Nachrichtenoptionen enthalten Umfragen, Checklisten, Markdown, Vorschau, zeitgesteuertes Senden und den Nachrichtentimer. Ein aktiver Timer bleibt am Composer sichtbar.
3. **Spezialwerkzeuge** werden gezielt geöffnet. Der Suchindex liegt innerhalb der Suchfilter. Der KI-Arbeitsbereich ist in den Erweiterungen und der Befehlspalette auffindbar. Nach Einrichtung eines KI-Profils bekommt er einen Platz in der Navigation.

## Details der Ansichten

- **Die Suche** fokussiert bei ihrer Auswahl die Eingabe. Treffer erscheinen als kompakte Liste mit eigener Zeile für den Ausschnitt. Absender, Raum, Zeitraum und Medienfilter sind einklappbar. Solange Filter wirken, zeigt die geschlossene Zeile ihre Anzahl. Beim Zurücksetzen bleibt der eingegebene Suchtext erhalten.
- **Die Chatliste** zeigt die Hauptansichten in einer einzeiligen Navigation. Bezeichnungen bleiben über Tooltip und Screenreader erreichbar. Der aktuelle Bereich steht darüber. Archiv und Lesezeichen liegen unter weiteren Ansichten. Der gewählte zusätzliche Bereich bleibt sichtbar. Die Seitenleiste lässt sich bis auf eine `72 px` schmale Avatar-Leiste einklappen (rastet unter `150 px` ein).
- **Der Composer** schwebt mit dem Button „Nach unten“ am unteren Rand des Chatbereichs; der Verlauf hält dynamisch Abstand (`--composer-clearance`), damit neue und letzte Nachrichten vollständig sichtbar bleiben.
- **Die Einstellungen** zeigen zuerst Basisoptionen mit direkter Vorschau und direkt erreichbarem Zurücksetzen. Individuelle Farben, Schrift, Hintergrund und weitere Darstellungseinstellungen liegen in einer geschlossenen Sektion. Erweiterte Benachrichtigungs- und Verhaltensoptionen sowie Tastenkürzel sind getrennt aufklappbar. Die Einstellungssuche öffnet passende Sektionen beim Wechsel zur gefundenen Kategorie.
- **Mit der Tastatur** öffnen Enter und Leertaste die Auswahl. Escape schließt offene Optionen und gibt den Fokus an deren Auslöser zurück. Beim Zurücksetzen der Suchfilter kehrt der Fokus zum Suchfeld zurück.

Die Gestaltung nutzt die vorhandenen Theme-Tokens und Bewegungspräferenzen. Jede sichtbar bleibende Aktion braucht entweder hohe Benutzungsfrequenz, direkten Bezug zum aktuellen Arbeitsschritt oder eine Sicherheitsfunktion.
