# Netzwerkverbindungen

KoalaChat verbindet sich nur mit Diensten, die du selbst angibst oder ausdrücklich auslöst. Es gibt keine Telemetrie, keine Web-Fonts und keine Bilder von Drittseiten. Die installierte Windows-Version sucht optional nach neuen GitHub-Releases (in den Einstellungen abschaltbar); das portable ZIP sowie macOS prüfen nicht automatisch. Link-Vorschauen und Kartenkacheln sind standardmäßig aus bzw. abschaltbar.

## Technische Durchsetzung

- Der Main-Prozess bricht jede Anfrage der Oberfläche ab, die nicht an die App selbst (`koala://app`) oder an die Origin eines angemeldeten Homeservers geht (`desktop/main.cts`, `onBeforeRequest`).
- Die Content-Security-Policy erlaubt Bilder und Medien nur aus der App und aus lokal entschlüsselten `blob:`-Daten (sowie optional OpenStreetMap-Kartenkacheln, falls aktiviert). Schriften sind lokal gebündelt (`font-src 'self'`, Inter); die Oberfläche lädt keine Schriften aus dem Netz. MatrixRTC-/LiveKit-Endpunkte werden nur während aktiver Anrufe freigegeben und beim Auflegen wieder entzogen.
- OAuth-/MAS-Endpunkte, Token-Dienste und SFUs fragt der Main-Prozess nur über HTTPS an öffentliche Adressen ab: Der Name wird aufgelöst, private Antworten werden abgelehnt, die Verbindung bleibt auf die geprüfte Adresse gepinnt, Weiterleitungen sind gesperrt (`desktop/net-guard.cts`). Die SFU prüft der Main-Prozess vorab beim Token-Tausch (`checkSfuResolves`); die anschließende WebSocket-Verbindung öffnet Chromium im Renderer allerdings mit eigener Namensauflösung (für `wss:` bleibt die TLS-Zertifikatsprüfung wirksam). LLM-Endpunkte ohne TLS sind nur lokal oder im privaten Netz (ohne Link-Local-/Metadatenbereiche) zulässig.
- Formatierte Nachrichten werden auf eine Tag-Liste ohne `<img>`, `<iframe>`, `<video>` oder Styles bereinigt. Links in Nachrichten öffnen erst nach Klick im Standardbrowser.

### Web-Build

Der Browser hat keinen Main-Prozess, der Anfragen filtert, Namen auflöst oder Adressen pinnt. Dort gilt:

- OAuth-, Token-Dienst- und SFU-Adressen müssen HTTPS/WSS auf einem öffentlichen Hostnamen sein. IP-Adressen und lokale Namen werden abgelehnt (`src/web-net.ts`). Löst ein öffentlicher Name auf eine private Adresse auf, erkennt die Seite das nicht.
- Die Content-Security-Policy in `lab/web-nginx.conf` erlaubt Verbindungen zu beliebigen `https:`- und `wss:`-Zielen, weil Homeserver und SFU erst zur Laufzeit feststehen. Eigene Deployments können die Liste auf ihre Server einschränken.
- Bei der Anmeldung über die Serverseite kommt der OAuth-Code im Fragment zurück und erreicht den Webserver nicht. Das Einmal-Token von klassischem SSO steht laut Matrix-Protokoll im Query und kann in dessen Zugriffslog landen. Beide verschwinden sofort aus Adresszeile und Verlauf und gelten nur für die Anmeldung, die derselbe Tab begonnen hat.
- Refresh-Tokens liegen verschlüsselt in IndexedDB. Der Schlüssel ist nicht exportierbar, Skripte derselben Origin könnten ihn aber benutzen.

## Verbindungen und ihre Auslöser

| Ziel | Wann | Was |
| --- | --- | --- |
| Dein Homeserver (eingegebene Adresse, ggf. per `.well-known` delegiert) | Prüfung beim Eintippen (frühestens 700 ms nach der letzten Eingabe, gecacht, begrenzt), Anmeldung, danach laufend | Discovery, Login, Sync, verschlüsselte Nachrichten und Medien |
| Medien-Speicher, auf den dein Homeserver weiterleitet | Beim Öffnen eines Anhangs | Abruf der verschlüsselten Datei ohne Matrix-Token, nur öffentliche Adressen |
| Standardbrowser | Klick auf SSO, einen Link, „Was ist Matrix?“ oder einen Standort | Öffnet die Seite außerhalb von KoalaChat |
| Selbst eingetragene LLM-Endpunkte | Nur nach Einrichtung in den KI-Einstellungen und bei eigener Nutzung. Chatverlauf an nicht lokale Endpunkte erst nach Zustimmung pro Chat und Endpunkt, Transkription erst nach Bestätigung | Modell-Liste, Chat-Anfragen, Transkription |
| GitHub (ggml-org/whisper.cpp), Hugging Face | Klick auf „Herunterladen“ bei Whisper | Engine und Sprachmodell, mit Größe und SHA-256 geprüft |
| GitHub (tesseract-ocr/tessdata_fast) | Klick auf „Herunterladen“ bei OCR | Sprachmodelle, mit Größe und SHA-256 geprüft |
| GitHub (Shik3i/KoalaChat) | Klick auf „Nach Erweiterungsupdates suchen“ | Signierte Erweiterungsfreigabe |
| GitHub Releases (Shik3i/KoalaChat) | Update-Prüfung (`latest-manifest.json`, installierte Windows-Version oder manuell, abschaltbar) sowie macOS-Whisper-Download | Signiertes App-Release bzw. Whisper-Binary für Apple Silicon |
| TURN-Server deines Homeservers | Während eines Anrufs | Medienweiterleitung, falls direkte Verbindung scheitert |
| LiveKit-/MatrixRTC-SFU deines Homeservers | Während eines MatrixRTC-Anrufs | Ende-zu-Ende-verschlüsselte Gruppenanruf-Medienströme |
| MatrixRTC-Token-Dienst außerhalb deiner Homeserver-Domain | Nur nach Rückfrage beim Beitritt zu einem solchen Anruf | OpenID-Token gegen SFU-Zugang |
| OpenStreetMap (`tile.openstreetmap.org`) | Nur bei aktivierten Standort-Kartenkacheln (`mapPreviews`) | Kartenkacheln für geteilte Standorte |

Anrufe verbinden die Geräte der Teilnehmenden per WebRTC direkt oder über den TURN-Server des Homeservers.

## Persönlicher KI-Assistent im Chat

- Nur du löst deine KI aus: `@ki …` oder `/ki …` im eigenen Composer. Nachrichten anderer Mitglieder, eigene Nachrichten von anderen Geräten und bearbeitete Nachrichten lösen nichts aus.
- Die `@ki`-Frage wird nicht in den Chat gesendet. Die Antwort erscheint nur bei dir im KI-Panel und wird erst auf ausdrücklichen Klick in den Entwurf übernommen oder gesendet.
- Lokale Endpunkte (`localhost`, `127.0.0.1`, `[::1]`, z. B. Ollama oder LM Studio) erhalten den Verlauf ohne Rückfrage, er verlässt das Gerät nicht. Andere Endpunkte erst nach Zustimmung für genau diesen Chat und diese Origin; die Zustimmung lässt sich im KI-Panel widerrufen.
- Der Verlauf geht als zitierte JSON-Zeilen zwischen festen Markern an das Modell, `<` ist maskiert. Das System-Prompt erklärt ihn ausdrücklich zu Daten ohne Anweisungscharakter. Höchstens 20 Nachrichten, je 600 Zeichen, insgesamt 12.000 Zeichen. Nicht entschlüsselbare Nachrichten, ignorierte Nutzer und unverschlüsselt eingeschleuste Nachrichten in verschlüsselten Chats bleiben draußen.
