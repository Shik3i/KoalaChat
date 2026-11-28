# Matrix Client-Server API in KoalaChat

Stand des Desktop-Clients. Ein SDK-Aufruf zählt als Unterstützung, wenn KoalaChat den Ablauf über seine Oberfläche auslöst oder das Ergebnis verarbeitet. Die Matrix-Spezifikation definiert weitere Client-Profile und Funktionen für Bridges, Bots und Serveradministration. Diese sind kein eigenes Desktop-Freigabekriterium. [Matrix Client-Server API](https://spec.matrix.org/latest/client-server-api/)

| Bereich | KoalaChat heute | Fehlende Client-Abläufe und Prüfmöglichkeit |
| --- | --- | --- |
| Einstieg und Anmeldung | Homeserver-URL, Passwortlogin, fortgesetzte Gerätesitzung | `/.well-known/matrix/client`, `/versions`, `/capabilities`, SSO/MAS/OIDC, Sitzungsablauf, Logout, Kontowechsel sowie optional Registrierung oder Wiederanmeldung. Lokales MAS-Profil und dedizierte matrix.org-Konten. |
| Sync | SDK verarbeitet `/sync`, Räume, Mitglieder, Ereignisse und To-Device-Nachrichten | Verschlüsselter Offline-Cache, Wiederverbindung, Lücken, Slidingsync-Evaluierung und Widget-/Push-Kontext. Neustart ohne Netzwerk und anschließend wieder verbinden. |
| Räume und Mitgliedschaft | Verschlüsselte DMs und private Gruppen, Einladung bei Erstellung, Beitritt aus Einladung. Gruppenhistorie ist ab dem Beitritt sichtbar. | Nachträgliches Einladen, Ablehnen, Verlassen, Vergessen, Räume per Alias beitreten, Klopfen, öffentliches Verzeichnis, Raumprofil und Raum-Upgrades. Zweite Instanz für Föderation. |
| Raumstruktur | Karten mit Raumnamen | Spaces über `m.space.child` und Raumhierarchie, Tags/Favoriten, `m.direct`-Kontodaten, Filter und Sortierung. Space und DM auch in Element öffnen. |
| Lesen und Navigation | Live-Timeline, formatierter Klartext, fehlende Schlüssel sichtbar, ältere Ereignisse über `/messages`, öffentliche `m.read`-Quittung auf ausdrückliche Aktion | Sprung über Permalink/Context/Zeitstempel, Threads, gepinnte Nachrichten, Suche, private `m.read.private`-Quittungen, `m.fully_read`-Markierung, Ungelesen-Zähler und Tippanzeige. |
| Senden und Bezüge | Verschlüsselter Text und Textdatei, lokale Entwürfe, Wiederholung | Antworten, Änderungen, Reaktionen, Erwähnungen, Redaction, Umfragen, Weiterleiten, Sprach- und Standortnachrichten. Drahtformat und Darstellung auf beiden Clients prüfen. |
| Medien | Verschlüsselte Textdatei, authentifizierter Download, lokale Entschlüsselung | Verschlüsselte Datei- und Bildauswahl, Originale und Miniaturen separat, mehrere Transfers mit Fortschritt, weitere Medienarten, Uploadgrenzen und Download-/Vorschaufehler. Ciphertext am Upload und entschlüsselte Datei beim Empfänger prüfen. |
| Kryptografie und Geräte | Persistenter Rust/WASM-Kryptostore, automatischer Schlüsseltransport und Verschlüsselung | Geräteübersicht, Cross-Signing, SAS/QR, Trust-Zustände, Secret Storage, Backup aktivieren und wiederherstellen, Key-Sharing-Regeln, History-Visibility-Anzeige und Session-Wechsel. Gegen Element prüfen. |
| Profile und soziale Funktionen | Matrix-ID im Konto und an Nachrichten | Anzeigename, Avatar, Profilansicht, Nutzerverzeichnis, blockieren/ignorieren, Presence nach Entscheidung und Terms-aware Identity-/Drei-Parteien-Einladungen. Test mit getrennten Profilen und Verzeichnisergebnissen. |
| Berechtigungen und Moderation | Homeserver prüft Aktionen | Rollen und Power-Levels anzeigen/ändern, Kick, Ban, Unban, Meldungen, Redaction, Join-Regeln und Serverrichtlinien. Mit Admin und normalen Mitgliedern testen. |
| Benachrichtigungen | Keine Client-Bedienung | Pushregeln, Raumstufen, Mentions, Benachrichtigungsliste, Vorschau, Ruhezeit, Systemintegration und später Android-Pusher. |
| Anrufe und Integrationen | Keine Client-Bedienung | MatrixRTC und Element Call, TURN/SFU, Audio/Video sowie optional Widgets und Server-Integrationen. Eigener interoperabler Laboraufbau. |

Sicherheitsrelevante Sonderfälle bleiben eigene Abnahmetests. Dazu gehören unbekannte Verschlüsselungszustände, Krypto-Fehler vor einem Upload, erlaubte Klartext-Leseräume und Statuswechsel bei Änderungen von Gerätevertrauen oder Raummitgliedschaft.

## Reihenfolge der nächsten Desktop-Arbeiten

1. Mitgliedschaft nach Raumerstellung, private Lesebestätigungen und Ungelesen-Status ergänzen.
2. Relationen und Raumorganisation abdecken. Antworten, Bearbeitung, Reaktionen, Threads und Spaces brauchen Tests mit derselben Timeline und Element-Gegenstelle.
3. Medienwarteschlange und verschlüsselte Bildvorschauen abnehmen. Danach die reguläre Netzunterbrechung und Offline-Sicht prüfen.
4. Gerätewechsel und Schlüsselwiederherstellung an einem separaten Element-Profil abnehmen. MAS/OIDC, zweite Homeserver-Instanz und MatrixRTC sind jeweils eigene Laboraufbauten.
