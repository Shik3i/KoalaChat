# UI- und Bewegungsaudit, erster Anruf ohne Einfrieren

Stand: 5. Dezember 2026, Branch `feat/matrixrtc`.

## Einfrieren beim ersten Anruf

- **Befund:** Beim ersten Anruf nach dem Start stand der Renderer auf beiden Seiten 1060 ms still. Gemessen wurde mit Long-Task-Observer und `requestAnimationFrame`-Lücken, zwei Clients liefen gegen das MatrixRTC-Labor. Das CPU-Profil zeigt die gesamte Zeit im Konstruktor `new RTCPeerConnection()`.
- **Ursache:** Chromium fragt beim ersten Peer-Connection-Aufbau synchron beim GPU-Prozess ab, welche Hardware-Videoencoder es gibt. Mit `--disable-accelerated-video-encode` dauert der Konstruktor 13 ms statt 1019 ms. Mit `--disable-gpu` dauert er 2 ms.
- **Lösung:** `VideoEncoder.isConfigSupported()` (WebCodecs) stellt dieselbe Abfrage asynchron, ohne Frame-Lücke (maximal 6 ms). Danach dauert der Konstruktor 2 ms.
  - Die Abfrage startet 2 s nach dem App-Start.
  - 1:1-Anrufe, Mesh-Gruppen und MatrixRTC warten vor der ersten Peer Connection darauf, höchstens 3 s. Code: `src/webrtc-warmup.ts`.
  - Die Hardware-Encoder bleiben aktiv.
- **Nachher:** kein Long Task und keine Frame-Lücke auf Anrufer- und Angerufenenseite (`.local/profile-call.mjs`).

## Bewegung an allen Oberflächen

Gemessen im laufenden Client mit lokalem Fixture-Homeserver (`.local/ui-motion-probe.mjs`):

- Alle 356 Bedienelemente haben Hover- und Klick-Übergänge.
- 64 Bereiche, die über `hidden` erscheinen, hatten weder Animation noch Übergang. Dazu gehören Suche und Filter, Formulare, Hinweise, Tipp-Anzeige, Anhänge, Teile des Anrufpanels, Verifizierung, App-Sperre und Erweiterungsdetails. Sie bekommen jetzt je nach Rolle eine dieser Bewegungen:
  - aufklappen
  - einblenden
  - zoomen
  - ploppen
  - schütteln (bei Fehlern)

  Nach der Änderung: 0 Bereiche ohne Bewegung.
- **Raumliste:** Bei jeder Änderung wurde sie komplett ersetzt und spielte die Einblendung für alle Einträge neu ab. Jetzt bleiben bestehende Zeilen ruhig oder gleiten per FLIP an ihre neue Position, nur neue Zeilen blenden ein. Beim Raumwechsel läuft im Listenbereich nur noch das Klick-Feedback.
- **Raumwechsel:** Der Verlauf blendet sanft ein.
- Alle Animationen werden bei reduzierter Bewegung (System oder App-Einstellung) sofort beendet.

## Koala

Die Maskottchen-Grafiken (49 Spritesheets) wurden mit echten Eingaben geprüft: Zeiger, Fensterbewegung, Klicks. Jeder gerenderte Frame wurde aufgezeichnet (`.local/koala-qa.mjs`).

- **Ohne Sprung:** Übergänge zwischen idle, Einlagen, walk, happy, yes und no, look-around, land → dizzy → getup und dem unteren Aufprall. Nichts reicht unter den Fensterboden.
- **Struggle:** startet beim Festhalten gelegentlich, kehrt sauber zurück, der Cooldown greift.
- **Offen:**
  - Beim Packen aus idle, walk oder dizzy und beim Start eines Wurfs durch Fensterruck wird hart auf die Zielpose geschnitten. Es fehlen Übergangsclips `grab-start` und `throw-*-start`.
  - `idle-scratch`, `idle-sneeze` und `idle-doze-jolt` kamen in 4 Minuten Ruhe nicht vor.

## Prüfungen

- `npm run verify`: 85 bestanden, 2 übersprungen (OAuth über MAS und OCR, dafür fehlt im Labor die Umgebung).
- MatrixRTC-Labortest: 1:1 und Dreiergruppe mit Medien, grün.
