# Matrix Client-Server API in KoalaChat

Stand des Desktop-Clients. Ein SDK-Aufruf zählt als Unterstützung, wenn KoalaChat den Ablauf über seine Oberfläche auslöst oder das Ergebnis verarbeitet. Die Matrix-Spezifikation definiert weitere Client-Profile und Funktionen für Bridges, Bots und Serveradministration. Diese sind kein eigenes Desktop-Freigabekriterium. [Matrix Client-Server API](https://spec.matrix.org/latest/client-server-api/)

| Bereich | KoalaChat heute | Fehlende Client-Abläufe und Prüfmöglichkeit |
| --- | --- | --- |
| Einstieg und Anmeldung | Homeserver-URL, Passwortlogin, fortgesetzte Gerätesitzung | `/.well-known/matrix/client`, `/versions`, `/capabilities`, SSO/MAS/OIDC, Sitzungsablauf, Logout, Kontowechsel sowie optional Registrierung oder Wiederanmeldung. Lokales MAS-Profil und dedizierte matrix.org-Konten. |
| Sync | SDK verarbeitet `/sync`, Räume, Mitglieder, Ereignisse und To-Device-Nachrichten. Begrenzter lokaler Verlaufscache mit Neustart ohne Netz, erhaltenen Entwürfen und Warteschlangen und automatischem Live-Sync nach Wiederverbindung. | Erweiterte Lückenbehandlung, Sliding Sync, Offline-Medien und Widget-/Push-Kontext. |
| Räume und Mitgliedschaft | Verschlüsselte DMs und private Gruppen, Einladung bei und nach Erstellung, Beitritt, Ablehnen, Verlassen. Gruppenhistorie ist ab dem Beitritt sichtbar. | Vergessen, Räume per Alias beitreten, Klopfen, öffentliches Verzeichnis, Raumprofil und Raum-Upgrades. Zweite Instanz für Föderation. |
| Raumstruktur | Zuletzt aktive Unterhaltungen, Gruppenfilter, Direktkontakte und Filter nach Namen oder Matrix-ID. Verfügbare `m.direct`-Kontodaten werden ausgewertet und beim Erstellen eines Direktchats ergänzt. Favoriten nutzen den Matrix-Tag `m.favourite`. | Spaces über `m.space.child` und Raumhierarchie, weitere Tags und Labortest mit Element als Gegenstelle. |
| Lesen und Navigation | Live-Timeline, formatierter Klartext, fehlende Schlüssel sichtbar, ältere Ereignisse über `/messages`, explizite öffentliche und private Lesebestätigungen, lokale Suche im geladenen und offline verfügbaren Verlauf. Unter **Ungelesen** erscheinen Räume mit Benachrichtigungen oder manueller `m.marked_unread`-Markierung. | Sprung über Permalink/Context/Zeitstempel, Threads, gepinnte Nachrichten, Suche über die gesamte verschlüsselte Historie, `m.fully_read`-Markierung und Tippanzeige. |
| Senden und Bezüge | Verschlüsselter Text und Textdatei, lokale Entwürfe, Wiederholung. Antworten mit `m.in_reply_to`, Zitat und Sprung zum geladenen Original. Eigene verschlüsselte Textnachrichten bearbeiten (`m.replace`). Eigene verschlüsselte Nachrichten nach Bestätigung per Redaction entfernen. | Reaktionen, Erwähnungen, Redaction durch Moderatoren, Umfragen, Weiterleiten, Sprach- und Standortnachrichten. Drahtformat und Darstellung zusätzlich mit Element prüfen. |
| Medien | Verschlüsselte Mehrfachauswahl bis 5 MiB je Datei. Lokale Warteschlange, Fortschritt, Wiederholung je Datei und authentifizierter Download. PNG, JPEG, WebP und GIF öffnen. Original und Miniatur separat verschlüsseln und über `file` und `thumbnail_file` abrufen. | Erweiterte Darstellung für weitere Medienarten, serverabhängige Uploadgrenzen und Element-Interoperabilität. |
| Kryptografie und Geräte | Persistenter Rust/WASM-Kryptostore, automatischer Schlüsseltransport und Verschlüsselung | Geräteübersicht, Cross-Signing, SAS/QR, Trust-Zustände, Secret Storage, Backup aktivieren und wiederherstellen, Key-Sharing-Regeln, History-Visibility-Anzeige und Session-Wechsel. Gegen Element prüfen. |
| Profile und soziale Funktionen | Matrix-ID und Gerät im Kontomenü. Kontaktliste aus Direktchats und explizite Suche im Matrix-Nutzerverzeichnis. | Profil bearbeiten, Matrix-Avatare abrufen, Kontakte blockieren/ignorieren, Presence und Terms-aware Identity-/Drei-Parteien-Einladungen. |
| Berechtigungen und Moderation | Homeserver prüft Aktionen | Rollen und Power-Levels anzeigen/ändern, Kick, Ban, Unban, Meldungen, Redaction, Join-Regeln und Serverrichtlinien. Mit Admin und normalen Mitgliedern testen. |
| Benachrichtigungen | Keine Client-Bedienung | Pushregeln, Raumstufen, Mentions, Benachrichtigungsliste, Vorschau, Ruhezeit, Systemintegration und später Android-Pusher. |
| Anrufe und Integrationen | Keine Client-Bedienung | MatrixRTC und Element Call, TURN/SFU, Audio/Video sowie optional Widgets und Server-Integrationen. Eigener interoperabler Laboraufbau. |

Sicherheitsrelevante Sonderfälle bleiben eigene Abnahmetests. Dazu gehören unbekannte Verschlüsselungszustände, Krypto-Fehler vor einem Upload, erlaubte Klartext-Leseräume und Statuswechsel bei Änderungen von Gerätevertrauen oder Raummitgliedschaft.

## Reihenfolge der nächsten Desktop-Arbeiten

1. Ungelesen-Status und sichtbare Lesemarker ergänzen.
2. Relationen und Raumorganisation abdecken. Antworten, Bearbeitung, Reaktionen, Threads und Spaces brauchen Tests mit derselben Timeline und Element-Gegenstelle.
3. Medienwarteschlange und verschlüsselte Bildvorschauen abnehmen. Danach die reguläre Netzunterbrechung und Offline-Sicht prüfen.
4. Gerätewechsel und Schlüsselwiederherstellung an einem separaten Element-Profil abnehmen. MAS/OIDC, zweite Homeserver-Instanz und MatrixRTC sind jeweils eigene Laboraufbauten.
