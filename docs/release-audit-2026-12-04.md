# Audit vor Release 0.2.0

Stand 4. Dezember 2026, Branch `feat/redesign`. Schwerpunkt auf dem, was seit den Audits [Desktop Performance und Sicherheit](desktop-performance-security-audit.md) und [Folgeaudit](desktop-followup-audit.md) neu ist: Redesign und Nachtrag ([Bericht](redesign-implementation-2026-12-04.md), [Nachtrag](redesign-followup-2026-12-04.md)), dazu Abhängigkeiten.

## Geprüft

- **Main-Prozess:** `sandbox`, `contextIsolation`, keine Node-Integration, Navigation und neue Fenster gesperrt, Webviews verboten, Berechtigungen nur für Medien vom eigenen Ursprung, CSP je Antwort, Absender-Prüfung der IPC-Handler, Größengrenzen für Zwischenablage, Downloads und Links (nur http/https ohne Zugangsdaten). Keine Befunde.
- **Renderer:** Alle `innerHTML`-Stellen. Nutzerinhalte laufen durch `safeHtml` (DOMPurify mit fester Tag- und Attributliste, nur http/https-Links, keine `data-`/`aria-`-Attribute außer Spoiler). Die neuen Module (`extension-cards.ts`, `person-page.ts`, `trust-chip.ts`) setzen nur konstante SVG-Markup per `innerHTML`, Texte per `textContent`. Keine Befunde.
- **Neue Krypto-Aktion:** „Neue Identität akzeptieren“ (`acceptIdentity`) läuft nur auf Klick in der Warnkarte und unterscheidet zwischen zurückgezogener Verifizierung (`withdrawVerificationRequirement`) und neuer, ungesehener Identität (`pinCurrentUserIdentity`).
- **Abhängigkeiten:** `npm audit` ohne Befund.

## Befunde und Behebung

| Befund | Art | Behebung |
| --- | --- | --- |
| Einstellungen: Das `close`-Event kommt eine Aufgabe nach dem Schließen; ein Kürzel direkt danach sah alte Einstellungen | Edge Case | Speichern und Anwenden schon beim Schließen-Klick und bei Escape, idempotent |
| Personenseite baute bei jedem Sync-Tick Listen und Avatar neu auf; Fokus auf „Öffnen“ ging verloren | Performance, Edge Case | Neuaufbau nur bei geänderter sichtbarer Information |
| Personenseite für die eigene ID bot Nachricht, Anruf und Ignorieren an (Fehler beim Klick) | Edge Case | Für die eigene ID ausgeblendet |
| Personenseite blieb offen, wenn ein Chat über Seitenleiste, Palette oder Benachrichtigung geöffnet wurde | Edge Case | `select()` schließt die Seite |

## Abhängigkeiten

- Aktualisiert: `dompurify` 3.5.0 → 3.5.1, `vite` 8.4.0 → 8.4.1, `@playwright/test` 1.65.1 → 1.65.2. `actions/checkout` auf v7.0.1 (Commit `3d3c42e`, gegen den Tag geprüft).
- Nicht aktualisiert: `@matrix-org/matrix-sdk-crypto-wasm` 19. `matrix-js-sdk` 45.2.0 (aktuell) pinnt 18.9.2 exakt; eine zweite Krypto-Version neben dem SDK wäre ein Risiko für den Krypto-Store. `@types/node` 26 passt nicht zu Node 24 aus `.node-version`; 24.19.4 ist die neueste 24er.
- Alle übrigen Pakete sind auf dem neuesten Stand.

## Ergebnis

Windows, Node 24.22.3, `npm run verify` nach allen Änderungen: 80 bestanden, 0 fehlgeschlagen, 1 übersprungen (OCR-Upstream-Test braucht `KOALA_TEST_EXTENSION_UPSTREAMS=1`).
