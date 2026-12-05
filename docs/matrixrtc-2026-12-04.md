# MatrixRTC-Anrufe (Element Call, Element X)

Stand 4. Dezember 2026, Branch `feat/matrixrtc`. Ergänzt den [Härtungsbericht](hardening-2026-12-04.md), der MatrixRTC noch als Grenze nennt.

## Was umgesetzt ist

- **Anrufsystem:** KoalaChat nimmt an MatrixRTC-Sitzungen teil (MSC4143, Raum-Slot `m.call#ROOM`), wie Element Call und Element X. Mitgliedschaft und Schlüsselaustausch übernimmt `MatrixRTCSession` aus matrix-js-sdk. Medien laufen über einen LiveKit-SFU (`livekit-client` 2.24.1).
- **Ende-zu-Ende-Verschlüsselung der Medien:** Jedes Gerät erzeugt einen eigenen Medienschlüssel. Das SDK verteilt ihn per verschlüsselter To-Device-Nachricht an die Geräte im Anruf. KoalaChat setzt die Schlüssel pro LiveKit-Teilnehmer in LiveKits E2EE-Worker (Insertable Streams), wie Element Call. Die SFU sieht nur verschlüsselte Frames.
- **Wann MatrixRTC genutzt wird:**
  - Läuft im Raum schon ein MatrixRTC-Anruf, tritt KoalaChat diesem bei, auf dem SFU der ältesten Mitgliedschaft.
  - Bietet der eigene Homeserver einen Transport an (`/_matrix/client/v1/rtc/transports`) und darf man im Raum den Call-Member-State senden, startet KoalaChat neue 1:1- und Gruppenanrufe über MatrixRTC.
  - Sonst bleibt es bei klassischen 1:1-Anrufen (`m.call.*`) und dem eigenen Gruppen-Mesh. Auf Servern ohne LiveKit ändert sich nichts.
- **Klingeln:** 1:1-Anrufe senden eine Ring-Benachrichtigung (MSC4075). Eingehende Ring-Benachrichtigungen von Element X, Element Call und KoalaChat lassen KoalaChat klingeln. Ablehnen sendet MSC4310 `rtc.decline`.
- **Token-Abruf im Main-Prozess:**
  - Ältere Dienste (`livekit_service_url`, lk-jwt-service bis 0.4): OpenID-Token des Homeservers an `/sfu/get` des Dienstes.
  - Neuere Server (`m.livekit` mit `url`): `get_token` über den Homeserver (MSC4195).
- **Berechtigungen:** Neue Gruppen erlauben allen Mitgliedern Anrufe (Powerlevel 0 für `org.matrix.msc3401.call.member`, wie Element). Fehlt die Berechtigung in einem bestehenden Raum, nutzt KoalaChat das Mesh oder meldet, dass ein Raumadmin Anrufe erlauben muss.
- **Raum-IDs ohne Serverteil** (Raumversion 12) werden akzeptiert.

## Netzwerk

Der Renderer erreicht weiterhin nur den Homeserver. Für einen Anruf kommen hinzu:

| Ziel | Wann | Was |
| --- | --- | --- |
| JWT-Dienst des Anrufs (`livekit_service_url`) | Beim Starten oder Beitreten eines MatrixRTC-Anrufs, nur aus dem Main-Prozess | OpenID-Token gegen LiveKit-Zugangstoken |
| LiveKit-SFU aus der Token-Antwort | Während des Anrufs | Signalisierung (WebSocket) und verschlüsselte Medien |

Der Main-Prozess prüft beide Adressen: https bzw. wss auf öffentlichen Hosts, keine IP-Literale, kein `localhost`, `.local` oder `.internal`. Ausnahme ist das lokale Labor auf `localhost`. Nur die SFU, die der Token-Abruf liefert, wird für die laufende Sitzung freigegeben. Der Dienst ist der des eigenen Homeservers oder der, den die älteste Anrufmitgliedschaft im Raum nennt.

## Nachweis

| Fall | Ergebnis |
| --- | --- |
| `test/matrixrtc.spec.ts` (Labor): KoalaChat ↔ KoalaChat 1:1-Video mit Klingeln, Annehmen und Auflegen. Dreier-Gruppenanruf mit Beitreten, Kamera einschalten und Verlassen. Mitgliedschaft als `org.matrix.msc3401.call.member` mit `foci_preferred` | bestanden, Video- und Audioframes auf allen Seiten |
| `test/matrixrtc.spec.ts`: URL-Prüfung für JWT-Dienst und SFU | bestanden |
| Element Web 1.12.36 mit eingebettetem Element Call (Labor): KoalaChat ruft an, Element nimmt an. Element ruft an, KoalaChat nimmt an. Video beidseitig, Auflegen in Element erreicht KoalaChat | bestanden |
| Live auf dem externen Testserver | nicht möglich: Der Server bietet keinen MatrixRTC-Transport an (`/rtc/transports` leer). Ohne LiveKit verhält sich KoalaChat dort wie bisher. |
| Element X auf einem Telefon | nicht geprüft. Element X nutzt dasselbe Protokoll wie Element Call. Die Abnahme braucht einen Homeserver mit LiveKit. |

## Labor

`docker compose --profile rtc up -d --wait synapse-rtc lk-jwt` startet:
- Synapse mit Transport-Konfiguration (`lab/homeserver-rtc.yaml`, `http://localhost:8028`, offene Registrierung nur für das Labor);
- LiveKit 1.13.11 im Dev-Modus;
- lk-jwt-service 0.4.1;
- einen TLS-Proxy, über den der JWT-Dienst OpenID-Tokens per Federation prüft.

Element Web für Interop-Tests: `vectorim/element-web:v1.12.36` mit `"features": {"feature_group_calls": true}` und `"element_call": {"use_exclusively": true}`.

## Was ein Homeserver für Element-X-Anrufe braucht

Einen LiveKit-SFU und den lk-jwt-service, eingetragen in Synapse unter `matrix_rtc.transports` (oder per `.well-known` `org.matrix.msc4143.rtc_foci`). Danach nutzen KoalaChat, Element Call und Element X dieselben Anrufe.
