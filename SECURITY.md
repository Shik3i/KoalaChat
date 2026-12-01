# Sicherheit

## Schutzmaßnahmen in KoalaChat

- Nachrichten und Anhänge werden ausschließlich Ende-zu-Ende-verschlüsselt gesendet. Ein Wire-Guard blockiert jedes unverschlüsselte Sende-Event (auch `m.call.*`), außer in ausdrücklich freigegebenen Klartext-Räumen für Text.
- Raumschlüssel gehen standardmäßig nur an Geräte, die vom eigenen Konto signiert sind. Die Freigabe für unverifizierte Geräte ist eine bewusste Einstellung mit dauerhafter Warnung.
- Sitzung, Datenbankschlüssel, Entwürfe, Suchindex und Anhänge liegen in einem Tresor: Electron `safeStorage` (Desktop), AES-GCM mit nicht exportierbarem Schlüssel in IndexedDB (Web) oder Android Keystore (Android).
- Update-Manifeste benötigen eine Ed25519-Signatur, eine HTTPS-URL, eine SHA-512-Prüfsumme und eine höhere Version als die installierte.
- Diagnoseberichte enthalten keine Matrix-IDs, Tokens, Server-URLs oder Nachrichteninhalte.

## Schwachstellen melden

Bitte melde Sicherheitslücken nicht öffentlich. Ein veröffentlichter Meldekanal (E-Mail oder GitHub Security Advisory) steht noch aus und wird vor dem ersten Release ergänzt.

## Nicht abgedeckt

Signierte Produktions-Releases, ein veröffentlichter Update-Server und Abnahmen auf echten Geräten stehen noch aus.
