# Netzwerkverbindungen

KoalaChat verbindet sich nur mit Diensten, die du selbst angibst oder ausdrücklich auslöst. Es gibt keine Telemetrie, keine Web-Fonts und keine Bilder von Drittseiten. Installierte Windows-Versionen sowie beschreibbare, nicht translokierte macOS-`.app`-Bundles suchen optional nach neuen GitHub-Releases (`latest-manifest.json` / `latest-manifest-darwin-arm64.json`, in den Einstellungen abschaltbar); das portable Windows-ZIP lädt Updates nicht automatisch nach. Link-Vorschauen und Kartenkacheln sind abschaltbar.

## Technische Durchsetzung

- Der Main-Prozess bricht jede Anfrage der Oberfläche ab, die nicht an die App selbst (`koala://app`) oder an die Origin eines angemeldeten Homeservers geht (`desktop/main.cts`, `onBeforeRequest`).
- Die Content-Security-Policy erlaubt Bilder und Medien nur aus der App (`koala://app`, inkl. profilgebundener lokaler Anpassungsdateien unter `koala://app/custom-asset/...` für eigene Hintergründe, Sounds und opt-in CSS) sowie aus lokal entschlüsselten `blob:`-Daten. Schriften sind lokal gebündelt (`font-src 'self'`, Inter); die Oberfläche lädt keine Schriften aus dem Netz. MatrixRTC-/LiveKit-Endpunkte werden nur während aktiver Anrufe freigegeben und beim Auflegen wieder entzogen.
- OAuth-/MAS-Endpunkte, Token-Dienste und SFUs fragt der Main-Prozess nur über HTTPS an öffentliche Adressen ab: Der Name wird aufgelöst, private Antworten werden abgelehnt, die Verbindung bleibt auf die geprüfte Adresse gepinnt, Weiterleitungen sind gesperrt (`desktop/net-guard.cts`). Die SFU prüft der Main-Prozess vorab beim Token-Tausch (`checkSfuResolves`); die anschließende WebSocket-Verbindung öffnet Chromium im Renderer allerdings mit eigener Namensauflösung (für `wss:` bleibt die TLS-Zertifikatsprüfung wirksam). LLM-Endpunkte ohne TLS sind nur lokal oder im privaten Netz (ohne Link-Local-/Metadatenbereiche) zulässig. Optionale Proxy-Regeln (`proxyRules`) werden validiert und über `session.defaultSession.setProxy` gesetzt. Bei aktiviertem `forceTurnRelay` erzwingen Anrufe `iceTransportPolicy: "relay"`.
- Formatierte Nachrichten werden auf eine Tag-Liste ohne `<img>`, `<iframe>`, `<video>` oder Styles bereinigt. Links in Nachrichten öffnen erst nach Klick im Standardbrowser.

## Verbindungen und ihre Auslöser

| Ziel | Wann | Was |
| --- | --- | --- |
| Dein Homeserver (eingegebene Adresse, ggf. per `.well-known` delegiert) | Prüfung beim Eintippen (frühestens 700 ms nach der letzten Eingabe, gecacht, begrenzt), Anmeldung, danach laufend | Discovery, Login, Sync, verschlüsselte Nachrichten und Medien |
| Medien-Speicher, auf den dein Homeserver weiterleitet | Beim Öffnen eines Anhangs | Abruf der verschlüsselten Datei ohne Matrix-Token, nur öffentliche Adressen |
| Standardbrowser | Klick auf SSO, einen Link, „Was ist Matrix?“ oder einen Standort | Öffnet die Seite außerhalb von KoalaChat |
| Selbst eingetragene LLM-Endpunkte | Nur nach Einrichtung in den KI-Einstellungen und bei eigener Nutzung. Chatverlauf an nicht lokale Endpunkte erst nach Zustimmung pro Chat und Endpunkt, Transkription erst nach Bestätigung | Modell-Liste, Chat-Anfragen, Transkription |
| GitHub (ggml-org/whisper.cpp, ggml-org/llama.cpp), Hugging Face | Klick auf „Herunterladen“ bei Whisper oder lokalem Mini-LLM | Engine, optionale VAD-/Qualitätsmodelle (`silero`, `small`, `large-v3-turbo`) bzw. `llama.cpp` + `Qwen3-1.7B-Q4_K_M.gguf`, mit Größe und SHA-256 geprüft. Der kuratierte Modell-Katalog (`src/model-catalog.ts`) zeigt zusätzlich kopierbare Befehle/Links und lädt nichts ungefragt herunter |
| GitHub (tesseract-ocr/tessdata_fast) | Klick auf „Herunterladen“ bei OCR | Sprachmodelle, mit Größe und SHA-256 geprüft |
| GitHub (Shik3i/KoalaChat) | Klick auf „Nach Erweiterungsupdates suchen“ | Signierte Erweiterungsfreigabe |
| GitHub Releases (Shik3i/KoalaChat) | Update-Prüfung (`latest-manifest.json` / `latest-manifest-darwin-arm64.json`, installierte Windows-Version und beschreibbare macOS-Bundles oder manuell, abschaltbar) sowie macOS-Whisper-Download | Signiertes App-Release bzw. Whisper-Binary für Apple Silicon |
| TURN-Server deines Homeservers | Während eines Anrufs | Medienweiterleitung, falls direkte Verbindung scheitert |
| LiveKit-/MatrixRTC-SFU deines Homeservers | Während eines MatrixRTC-Anrufs | Ende-zu-Ende-verschlüsselte Gruppenanruf-Medienströme |
| MatrixRTC-Token-Dienst außerhalb deiner Homeserver-Domain | Nur nach Rückfrage beim Beitritt zu einem solchen Anruf | OpenID-Token gegen SFU-Zugang |
| OpenStreetMap (`tile.openstreetmap.org`) | Nur bei aktivierten Standort-Kartenkacheln (`mapPreviews`) | Kartenkacheln für geteilte Standorte |
| Selbst eingetragener GIF-Endpunkt (`gifSearchEndpoint`) | Optional, standardmäßig deaktiviert; nur auf explizite Suche | Suchbegriff + eigener API-Key; ausgewählte GIFs werden verschlüsselt als Anhang gesendet *(Hinweis: auf Desktop blockieren `onBeforeRequest`/CSP derzeit direkte Dritt-Host-Requests, Main-Prozess-Proxy ist offen)* |

Anrufe verbinden die Geräte der Teilnehmenden per WebRTC direkt oder über den TURN-Server des Homeservers.

## Persönlicher KI-Assistent im Chat

- Nur du löst deine KI aus: `@ki …` oder `/ki …` im eigenen Composer. Nachrichten anderer Mitglieder, eigene Nachrichten von anderen Geräten und bearbeitete Nachrichten lösen nichts aus.
- Die `@ki`-Frage wird nicht in den Chat gesendet. Die Antwort erscheint nur bei dir im KI-Panel und wird erst auf ausdrücklichen Klick in den Entwurf übernommen oder gesendet.
- Lokale Endpunkte (`localhost`, `127.0.0.1`, `[::1]`, z. B. Ollama oder LM Studio) erhalten den Verlauf ohne Rückfrage, er verlässt das Gerät nicht. Andere Endpunkte erst nach Zustimmung für genau diesen Chat und diese Origin; die Zustimmung lässt sich im KI-Panel widerrufen.
- Der Verlauf geht als zitierte JSON-Zeilen zwischen festen Markern an das Modell, `<` ist maskiert. Das System-Prompt erklärt ihn ausdrücklich zu Daten ohne Anweisungscharakter. Höchstens 20 Nachrichten, je 600 Zeichen, insgesamt 12.000 Zeichen. Nicht entschlüsselbare Nachrichten, ignorierte Nutzer und unverschlüsselt eingeschleuste Nachrichten in verschlüsselten Chats bleiben draußen.
