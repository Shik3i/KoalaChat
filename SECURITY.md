# Sicherheit

## Schutzmaßnahmen in KoalaChat

- Nachrichten und Anhänge werden ausschließlich Ende-zu-Ende-verschlüsselt gesendet. Ein Wire-Guard blockiert jedes unverschlüsselte Sende-Event (auch `m.call.*`), außer in ausdrücklich freigegebenen Klartext-Räumen für Text.
- Raumschlüssel gehen standardmäßig nur an Geräte, die vom eigenen Konto signiert sind. Die Freigabe für unverifizierte Geräte ist eine bewusste Einstellung mit dauerhafter Warnung.
- Der Desktop schützt lokale Profilzustände mit Electron `safeStorage`. Der experimentelle Web-Pfad verwendet einen nicht exportierbaren AES-GCM-Schlüssel in IndexedDB. Android Keystore ist für eine spätere Android-Auslieferung vorgesehen.
- Update-Manifeste benötigen eine Ed25519-Signatur, eine HTTPS-URL, eine SHA-512-Prüfsumme und eine höhere Version als die installierte.
- OAuth-/MAS-Endpunkte, Matrix-RTC-Token-Dienste und SFUs werden per DNS geprüft, auf die geprüfte öffentliche Adresse festgelegt und ohne Weiterleitung abgefragt. Lokale Adressen nur, wenn der Homeserver selbst lokal ist. Vor einem Anruf über einen Call-Server außerhalb der eigenen Homeserver-Domain fragt KoalaChat nach, bevor ein OpenID-Token das Gerät verlässt.
- Release-Pakete setzen Electron-Fuses (kein `RunAsNode`, keine `NODE_OPTIONS`, kein `--inspect`) und ignorieren Labor- und Test-Umgebungsvariablen.
- Die Sichtschutz-PIN ist mit PBKDF2-SHA-256 und Salz gespeichert und hat eine wachsende Wartezeit. Sie verdeckt die Oberfläche, verschlüsselt das Profil aber nicht; dafür gibt es den Profilschutz.
- Große Anhänge werden im Hauptprozess gestreamt entschlüsselt und erst nach bestandener SHA-256-Prüfung unter ihrem Namen abgelegt.
- Lokale Anpassungsdateien (eigene Hintergründe, Sounds, opt-in Custom CSS) liegen profilgebunden im App-Verzeichnis, werden per Magic-Bytes und Größenlimit geprüft, bei gesperrtem Tresor nicht ausgeliefert und beim Profil-Entfernen gelöscht. Theme-Packs und Einstellungsimporte aktivieren `customCssEnabled`, `customCss` und `overlayDisplay` niemals automatisch.
- Deep Links (`koalachat://`, `matrix://`), OS-Schnellaktionen und globale Overlay-/Voice-Hotkeys werden bei gesperrtem Profil nicht ausgeführt. Das optionale native DirectX/Vulkan-Overlay existiert derzeit nur als getestetes Protokoll-Crate (`desktop/native/overlay/`) ohne ausgelieferte DLL-Injektion.
- Diagnoseberichte enthalten keine Matrix-IDs, Tokens, Server-URLs oder Nachrichteninhalte.

## Schwachstellen melden

Bitte melde Sicherheitslücken nicht öffentlich, sondern privat über [GitHub Security Advisories](https://github.com/Shik3i/KoalaChat/security/advisories/new). Keine Zugangsdaten, Tokens, Wiederherstellungsschlüssel oder Nachrichteninhalte beifügen.

## Nicht abgedeckt

Ed25519-signierte Vorab-Releases (Windows x64 und macOS arm64) samt `latest-manifest.json` werden über GitHub Releases bereitgestellt. Eine Windows-Codesignatur (SmartScreen), macOS-Notarisierung und vollständige Geräteabnahmen auf physischer Hardware stehen noch aus.
