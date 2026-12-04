# Härtung vor dem Produktivtest: Anmeldung, Anrufe, Schlüssel, Benachrichtigungen

Stand 4. Dezember 2026, Branch `feat/oidc-calls-hardening`, Grundlage für 0.3.0. Getestet im lokalen Labor (Synapse, Synapse mit MAS, Element Web 1.12.36) und live auf einem externen Synapse-Homeserver mit getrennten Testkonten nach der [Kontenanleitung](../lab/external-accounts/README.md).

## Umgesetzt

| Bereich | Änderung | Nachweis |
| --- | --- | --- |
| Anmeldung | Native OAuth 2.0 für Homeserver mit Matrix Authentication Service (MSC3861, wie matrix.org): Discovery über `auth_metadata`, dynamische Client-Registrierung, PKCE S256 mit Loopback-Redirect auf `127.0.0.1`, eigene Geräte-ID im Scope. Refresh-Token bleiben im Main-Prozess, der Renderer erneuert Zugriffstoken über die Preload-Bridge. Abmelden widerruft die Sitzung. Geräte anderer Sitzungen werden über die Kontoseite des Servers beendet (MSC4191). | `test/oauth-mas.spec.ts` gegen MAS 1.30.0 mit 75 s Token-Laufzeit: Anmeldung, automatische Erneuerung, altes Token 401, Widerruf beim Abmelden |
| Anmeldung | Login-Seite zeigt bei OAuth-Servern nur „Weiter mit …“, keine Passwortfelder. | dieselbe Suite |
| Schlüssel | Jeder Start ist ein Initial-Sync ohne Gerätelisten-Änderungen. KoalaChat markiert deshalb alle verfolgten Nutzer als veraltet. Raumschlüssel gehen so auch an Geräte, die während der Offline-Zeit hinzukamen (zum Beispiel ein neues Element). | Labor-Skript: Element-Gerät nach KoalaChat-Neustart entschlüsselt Nachrichten |
| Verifizierung | Offene Selbstverifizierungen, die vor dem Start begonnen wurden, werden angeboten. Die empfangende Seite kann den Emoji-Vergleich starten. | Element Web ↔ KoalaChat live: SAS-Vergleich erfolgreich |
| Abmelden | Warnung mit „Trotzdem abmelden“, wenn verschlüsselte Räume bestehen und die Schlüsselsicherung nicht aktiv ist. | `test/desktop.spec.ts` |
| Diagnose | „Diagnose kopieren“ enthält Sync-, Login- und Kryptozustand ohne Kennungen. | `test/desktop.spec.ts` prüft Felder und Abwesenheit von Server- und Nutzernamen |
| Bilder | Bild erscheint als Vorschau ohne Dateinamen und ohne „Öffnen“-Knopf. Ein Klick öffnet das Original. | `test/desktop.spec.ts`, Live-Suite |
| Benachrichtigungen | Stummschalten wird als Push-Regel auf dem Server gespeichert (Override-Regel mit `room_id`, wie Element). In anderen Clients stummgeschaltete Räume bleiben in KoalaChat still. „Nur Erwähnungen“ nutzt die Hervorhebung der Push-Regeln. | `test/push-rules.spec.ts` in beide Richtungen |

## Interoperabilität

| Fall | Ergebnis |
| --- | --- |
| Live-Suite `npm run test:external -- --calls --all-accounts` (verschlüsselter Direktchat, Bilder, Audio- und Videoanruf, verpasster Anruf, Gruppe mit vier Konten, Dreier-Gruppenanruf mit Wiederbeitritt) | bestanden |
| KoalaChat ↔ Element Web live: Emoji-Verifizierung, Audioanruf KoalaChat → Element, Auflegen in KoalaChat, Videoanruf Element → KoalaChat, Auflegen in Element | bestanden |
| Gruppe mit vier Konten, erster Lauf | einmal fehlgeschlagen ohne sichtbaren Grund, Wiederholung bestanden. Der Dialog zeigt jetzt den Matrix-Fehlercode und bei `M_LIMIT_EXCEEDED` einen eigenen Hinweis. |

## Grenzen

- **Element X und Element Call** nutzen MatrixRTC mit einem LiveKit-Server. KoalaChat spricht die klassischen 1:1-Anrufe (`m.call.*`) und eigene Gruppenanrufe. Anrufe mit Element X brauchen MatrixRTC-Unterstützung in KoalaChat und einen LiveKit-Dienst auf dem Homeserver. Der getestete Live-Server bietet keinen an (`/_matrix/client/v1/rtc/transports` ist leer). Das ist ein eigener Meilenstein.
- OAuth ist im Labor mit MAS geprüft. Der Live-Server nutzt Passwort-Login. Gegen matrix.org ist nur die Metadaten-Erkennung geprüft, keine echte Anmeldung.
- Synapse begrenzt wiederholte Logins pro Konto. Live-Läufe mit Element brauchen einige Minuten Abstand.

## Labor

`docker compose --profile mas up -d --wait synapse-mas` startet Synapse mit MAS (`http://localhost:8018`, MAS unter `http://localhost:8090`). Konfiguration in `lab/homeserver-mas.yaml` und `lab/mas.yaml`. Die Konfigurationsdateien von MAS werden zusammengeführt, Listen dabei aber angehängt. Das Overlay darf deshalb Listener und Passwortschemata nicht wiederholen.
