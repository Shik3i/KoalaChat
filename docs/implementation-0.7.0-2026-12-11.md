# Umsetzung des Audits vom 11. Dezember 2026 (KoalaChat 0.7.0)

Stand 11. Dezember 2026. Umsetzung der Befunde aus dem [Audit 0.6.2](audit-2026-12-11.md); das Audit selbst bleibt unverändert. Release Notes: [0.7.0](release-notes/0.7.0.md).

## Phase 1

Am selben Tag umgesetzt, Version noch 0.6.2, nicht committet:

- **F-36:** `html`/`body` begrenzt und ohne Überlauf, `#app` mit fester Höhe (`100dvh`), `overscroll-behavior` am Verlauf; alle `scrollIntoView`-Aufrufe über `scrollIntoNearest` ([src/scroll.ts](../src/scroll.ts)) mit `container: "nearest"`. Test: [test/timeline-ux.spec.ts](../test/timeline-ux.spec.ts) prüft nach Rad-Scroll und `scrollIntoView`, dass das Dokument nicht scrollt.
- **F-38:** Standard `readOnOpen: "public"`, einmalige Migration alter `manual`-Profile über `readDefaultsVersion`; Quittung für neue Nachrichten, wenn Raum offen, Fenster fokussiert und Verlauf unten (gedrosselt 800 ms, erneut bei Fokus); Zähler zählt Nachrichten anderer nach der eigenen Leseposition (`unreadMessages`), Push-Zähler nur als Untergrenze, wenn die Leseposition außerhalb des geladenen Verlaufs liegt; Badge lässt lokal oder per Push-Regel stummgeschaltete Räume weg. Test: [test/unread-and-read-defaults.spec.ts](../test/unread-and-read-defaults.spec.ts). Der Inbox-Schritt in [test/desktop-complete-features.spec.ts](../test/desktop-complete-features.spec.ts) wählt jetzt ausdrücklich `manual`.
- **L-01:** Listener und Intervalle aus `open()` (Formate, Bot-Intervall, Trust-Chip) hängen an einem `AbortController` je Sitzung, den `open()` und `forgetSession()` beenden.
- **S-06:** SFU-Ursprünge werden je Anruf gezählt und mit `rtc:release` beim Auflegen oder fehlgeschlagenen Beitritt freigegeben.
- **S-04a:** `KOALA_TEST_SSO_AUTO` wirkt nur mit `KOALA_LAB_PROFILE`.
- **Electron** 45.7.0 (nur der Electron-Eintrag im Lockfile geändert).

Prüfung: `npm run typecheck` und `npm run build` grün. Volle Labor-Suite (`npx playwright test` gegen Synapse, Node 25.2.1 statt 24.22.3): 109 bestanden, 3 übersprungen, 1 Fehlschlag durch die gewollte Verhaltensänderung (Inbox-Schritt, siehe oben); nach Anpassung `desktop-complete-features.spec.ts` und `timeline-ux.spec.ts` einzeln grün. Nicht geprüft: dass der F-36-Test mit dem alten CSS fehlschlägt, Lesebestätigungen im offenen Chat gegen echtes Synapse (nur Einheitentest der Zählung), S-06 im echten Anruf, macOS.

## Phasen 2 bis 5

Alle übrigen Phasen als Version 0.7.0 umgesetzt, nicht committet. Release Notes: [0.7.0](release-notes/0.7.0.md).

- **S-02/S-03:** [desktop/net-guard.cts](../desktop/net-guard.cts) (`guardedFetch`: Auflösung, private Adressen gesperrt, Adresse gepinnt, keine Weiterleitung); OAuth, Token-Dienst und SFU nutzen ihn, `localhost` nur bei lokalem Homeserver. Fremder Call-Host nur nach Rückfrage (`ownCallHost`, `approvedCallHosts`).
- **S-04b:** Fuses im Produktionspaket mit Rücklesen ([scripts/package-desktop.mjs](../scripts/package-desktop.mjs)), `KOALA_LAB_*`/`KOALA_TEST_*` im Release-Build gelöscht ([desktop/release-env.cts](../desktop/release-env.cts)).
- **S-05:** `http://` für LLM nur lokal oder privat. **S-07:** PBKDF2 mit Salz, Umstellung alter Hashes, wachsende Sperre, Umbenennung in „Sichtschutz-Sperre“.
- **P-05/P-06/P-04/P-02:** Mitglieder- und Tipplisten je Raum gecacht, Thread-Puffer je Raum, zwei Medien-Pools mit ablaufender Fehlersperre, Offline-Start-Budget in `verify`.
- **E-02:** [desktop/media-save.cts](../desktop/media-save.cts) mit `session:save-media`; Leerlauf- statt Gesamt-Timeout auch für `session:download-media`.
- **F-37 (#28):** [src/confirm-requests.ts](../src/confirm-requests.ts), Format in [desktop-features](desktop-features.md#bestätigungsanfragen-f-37).
- **Abhängigkeiten:** livekit-client 2.26.3 (#26), `@types/node` 24.19.5 statt 26 aus #24 (Laufzeit ist Node 24). #25 crypto-wasm 19 nicht übernommen: `matrix-js-sdk` 45.2.0 pinnt 18.9.2.
- **Web (#23, #14):** Paritätstabelle in [Parität](parity.md#web-und-desktop-stand-070), PWA-Test [test/pwa.spec.ts](../test/pwa.spec.ts).

Prüfung mit Node 24.22.3: `npm run verify` grün (Typecheck, Build, Labor-Suite 122 bestanden, 1 übersprungen – OCR braucht Upstream-Netz; Raumwechsel 5.000 Nachrichten Median 39 ms; Offline-Start Median 1,31 s), MAS- und RTC-Labor liefen mit (echter LiveKit-Anruf). `npm audit` 0, `git diff --check` sauber, Paket ohne `--production` gebaut, Smoke-Test bestanden.

Nicht geprüft: Produktionspaket mit Fuses (benötigt Signierschlüssel; Fuses nur an einer kopierten `electron.exe` gesetzt und `RunAsNode` als wirkungslos bestätigt), Rückfrage bei fremdem Call-Host gegen einen echten fremden Server, großer Anhang über die Oberfläche gegen echtes Synapse (nur Stream-Funktion mit 40 MiB), F-37 gegen Element als Gegenstelle, PWA-Installation und Web-Push im echten Browser, macOS.

## Nachaudit und F-08-Rest

Zweites Audit des gesamten Diffs (gleicher Tag). Behoben: `ownCallHost` erkannte jede Nachbar-Subdomain der Homeserver-Elterndomain als eigen (Umgehung von S-03 bei geteilten Domains wie dynamischem DNS); Web-Build bot großen Anhang zum Direktspeichern an, ohne es zu können; Teildatei nach Absturz blockierte erneutes Speichern; Anhänge über 25 MiB ohne oder mit falschem `info.size` ließen sich nicht speichern; Leerlauf-Timer liefen nach Fehlern weiter; Caches für Mitglieder und Tippen wurden bei `stop()` und Sync-Wechsel nicht geleert; MSC4195-Anrufe fragten unnötig nach; Bestätigungsanfragen anderer Konten fehlten bei gesetztem Kontofilter. Offen und dokumentiert: Die WebSocket-Verbindung der Oberfläche zur SFU ist nicht auf die geprüfte Adresse gepinnt.

F-08-Rest ([#11](https://github.com/Shik3i/KoalaChat/issues/11)): Formeln mit Temml ([src/maths.ts](../src/maths.ts)), Bot-Läufe als Block, „Kopieren“ als angezeigter Text neben „Quelltext kopieren“. Dabei gefunden: DOMPurify prüfte den Wert von `data-mx-maths` gegen die URL-Regel und entfernte ihn, deshalb kam bisher nie eine Formel an. Test: [test/bot-rendering.spec.ts](../test/bot-rendering.spec.ts).

## Nach dem Release

Drittes Audit nach der Veröffentlichung: Mehrfaches schnelles Absenden der Sichtschutz-PIN prüfte parallel und zählte so mehr Versuche als vorgesehen; jetzt läuft eine Prüfung nach der anderen, der Knopf ist währenddessen gesperrt. Dependabot ignoriert Major-Sprünge von `@types/node` (Laufzeit Node 24) und `@matrix-org/matrix-sdk-crypto-wasm` (folgt dem Pin von `matrix-js-sdk`); die überholten PRs #24 und #25 sind geschlossen. Sprachdateien (de/en) haben dieselben Schlüssel, alle im Code verwendeten Schlüssel existieren. Bekannt und nicht geändert, weil datiert: ein toter Link in [audit-2026-12-06.md](audit-2026-12-06.md) auf `production-test-findings.md`.
