# Matrix Client-Server API in KoalaChat

Übersicht für den Desktop-Entwicklungsstand vom 28. Dezember 2026 (`0.13.9`, Zweig `improve-customization`). Abnahme gilt jeweils für die ausgeführte Gegenstelle und den geprüften Ablauf. Details zu Oberfläche und Grenzen stehen in der [Desktop-Funktionsübersicht](desktop-features.md). Die [Abnahmematrix](parity.md) enthält die plattformspezifischen Prüffälle.

| Bereich | Implementierter Desktop-Ablauf | Eigene Abnahme |
| --- | --- | --- |
| Anmeldung | Homeserver-URL, Discovery, Passwort, Browser-SSO, getrennte Profil- und Kontokontexte | MAS/OIDC und externe Discovery-Varianten |
| Sync und Räume | SDK-Sync, DMs, Gruppen, Einladungen, Verzeichnis, Threads, Spaces, lokale Suche und begrenzter Offline-Cache | Element-Gegenstelle, Föderation und nicht geladener Verlauf |
| Senden | Verschlüsselter Text mit Antworten, Bearbeiten, Redaction, Reaktionen und Anhängen, lokale Entwürfe und Warteschlange | Interoperabilität je Ereignistyp und Zustellfehler |
| Geräte | Cross-Signing, SAS, QR-Bild, Widerruf, Secret Storage und Wiederherstellung | Recovery und Gerätewechsel mit Element |
| Benachrichtigungen | Desktop-Benachrichtigungen, Mentions, Inbox und lokale Einstellungen | Betriebssystemzustände und plattformübergreifende Push-Regeln |
| Anrufe | Verschlüsselte 1:1-Anrufe sowie MatrixRTC-/Element-Call-kompatible Gruppenanrufe | Physische Geräte, getrennte Netze und breite Element-Call-Interoperabilität |

[Matrix Client-Server API](https://spec.matrix.org/latest/client-server-api/)

## Historische Bestandsaufnahme vom 29. November 2026

Die folgende Tabelle und Arbeitsreihenfolge dokumentieren den damaligen Stand. Mehrere dort als fehlend geführte Funktionen sind inzwischen implementiert. Die Prüffälle bleiben als Referenz erhalten.

| Bereich | KoalaChat heute | Fehlende Client-Abläufe und Prüfmöglichkeit |
| --- | --- | --- |
| Einstieg und Anmeldung | Homeserver-URL, Passwortlogin, fortgesetzte Gerätesitzung, Logout, Wiederanmeldung nach Ablauf und Rücksetzen einer unlesbaren lokalen Sitzung. Die Wiederherstellung beibehaltener Textentwürfe ist an Homeserver und Matrix-ID gebunden. | `/.well-known/matrix/client`, `/versions`, `/capabilities`, SSO/MAS/OIDC, gleichzeitiger Mehrkontenbetrieb und optionale Registrierung. Lokales MAS-Profil und dedizierte matrix.org-Konten. |
| Sync | SDK verarbeitet `/sync`, Räume, Mitglieder, Ereignisse und To-Device-Nachrichten. Begrenzter lokaler Verlaufscache mit Neustart ohne Netz, erhaltenen Entwürfen und Warteschlangen und automatischem Live-Sync nach Wiederverbindung. | Erweiterte Lückenbehandlung, Sliding Sync, Offline-Medien und Widget-/Push-Kontext. |
| Räume und Mitgliedschaft | Verschlüsselte DMs und private Gruppen, Einladung bei und nach Erstellung, Beitritt, Ablehnen, Verlassen. Im Direktchat ist die erneute Einladung auf dieselbe Matrix-ID beschränkt. Eine weitere Person wird über eine eigene Gruppe hinzugefügt. Räume mit aktiver Mitgliedschaft oder Einladung einer dritten Person erscheinen als Gruppen. | Vergessen, Räume per Alias beitreten, Klopfen, öffentliches Verzeichnis, Raumprofil und Raum-Upgrades. Zweite Instanz für Föderation. |
| Raumstruktur | Zuletzt aktive Unterhaltungen, Gruppenfilter, Direktkontakte und Filter nach Namen oder Matrix-ID. Ein sichtbarer Direktchat je Matrix-ID mit Zugriff auf weitere vorhandene Verläufe. Vorhandene Räume aus `m.direct`, erkannte Direktchats und offene Einladungen werden wiederverwendet. Favoriten nutzen den Matrix-Tag `m.favourite`. | Spaces über `m.space.child` und Raumhierarchie, weitere Tags und Labortest mit Element als Gegenstelle. |
| Lesen und Navigation | Live-Timeline, formatierter Klartext, fehlende Schlüssel sichtbar, ältere Ereignisse über `/messages`, explizite öffentliche und private Lesebestätigungen, lokale Suche im geladenen und offline verfügbaren Verlauf. Unter **Ungelesen** erscheinen Räume mit Benachrichtigungen oder manueller `m.marked_unread`-Markierung. Die gespeicherte Leseposition wird als `m.fully_read` geführt. | Sprung über Permalink/Context/Zeitstempel, Threads, gepinnte Nachrichten, Suche über die gesamte verschlüsselte Historie und Tippanzeige. |
| Senden und Bezüge | Verschlüsselter Text und Textdatei, lokale Entwürfe, Wiederholung. Antworten mit `m.in_reply_to`, Zitat und Sprung zum geladenen Original. Eigene verschlüsselte Textnachrichten bearbeiten (`m.replace`). Eigene verschlüsselte Nachrichten nach Bestätigung per Redaction entfernen. | Reaktionen, Erwähnungen, Redaction durch Moderatoren, Umfragen, Weiterleiten, Sprach- und Standortnachrichten. Drahtformat und Darstellung zusätzlich mit Element prüfen. |
| Medien | Verschlüsselte Mehrfachauswahl bis 5 MiB je Datei. Lokale Warteschlange, Fortschritt, Wiederholung je Datei und authentifizierter Download. PNG, JPEG, WebP und GIF öffnen. Original und Miniatur separat verschlüsseln und über `file` und `thumbnail_file` abrufen. | Erweiterte Darstellung für weitere Medienarten, serverabhängige Uploadgrenzen und Element-Interoperabilität. |
| Kryptografie und Geräte | Persistenter Rust/WASM-Kryptostore, automatischer Schlüsseltransport und Verschlüsselung. Geräteübersicht, Widerruf, Cross-Signing und Signieren eigener Geräte per SAS oder QR-Bild. Secret Storage und Raumschlüsselsicherung einrichten und mit dem Wiederherstellungsschlüssel auf einem frischen Gerät öffnen. | Weitere Server-Anmeldemethoden für den Widerruf, QR per Kamera, Key-Sharing-Regeln, History-Visibility-Anzeige und Session-Wechsel. Sicherung und Wiederherstellung mit Element abnehmen. |
| Profile und soziale Funktionen | Matrix-ID und Gerät im Kontomenü. Kontaktliste aus Direktchats und explizite Suche im Matrix-Nutzerverzeichnis. | Profil bearbeiten, Matrix-Avatare abrufen, Kontakte blockieren/ignorieren, Presence und Terms-aware Identity-/Drei-Parteien-Einladungen. |
| Berechtigungen und Moderation | Homeserver prüft Aktionen | Rollen und Power-Levels anzeigen/ändern, Kick, Ban, Unban, Meldungen, Redaction, Join-Regeln und Serverrichtlinien. Mit Admin und normalen Mitgliedern testen. |
| Benachrichtigungen | Keine Client-Bedienung | Pushregeln, Raumstufen, Mentions, Benachrichtigungsliste, Vorschau, Ruhezeit, Systemintegration und später Android-Pusher. |
| Anrufe und Integrationen | Keine Client-Bedienung | MatrixRTC und Element Call, TURN/SFU, Audio/Video sowie optional Widgets und Server-Integrationen. Eigener interoperabler Laboraufbau. |

Sicherheitsrelevante Sonderfälle bleiben eigene Abnahmetests. Dazu gehören unbekannte Verschlüsselungszustände, Krypto-Fehler vor einem Upload, erlaubte Klartext-Leseräume und Statuswechsel bei Änderungen von Gerätevertrauen oder Raummitgliedschaft.

## Reihenfolge der nächsten Desktop-Arbeiten

1. Reaktionen, Threads und Spaces abdecken. Relationen und Raumorganisation zusätzlich mit einer Element-Gegenstelle testen.
2. Medienwarteschlange und verschlüsselte Bildvorschauen mit Element abnehmen.
3. Gerätewechsel und Schlüsselwiederherstellung an einem separaten Element-Profil abnehmen. MAS/OIDC, zweite Homeserver-Instanz und MatrixRTC sind jeweils eigene Laboraufbauten.
