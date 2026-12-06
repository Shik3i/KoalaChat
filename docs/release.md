# Desktop-Release

## Ablauf (lokal)

Releases entstehen auf einem Windows-x64-Rechner des Maintainers. GitHub dient nur als Ablage für Tag und Release-Dateien; es laufen keine CI-Jobs.

1. Version in `package.json` setzen (`X.Y.Z`) und `docs/release-notes/X.Y.Z.md` schreiben, committen und `main` pushen. Der Pre-Push-Hook führt dabei `npm run verify` aus.
2. Probelauf mit Node aus `.node-version`:
   ```powershell
   npm run release
   ```
   Prüft Arbeitsbaum und Version, führt `npm audit` und die Typprüfung aus, baut das Paket mit `--production`, signiert das Update-Manifest, prüft Signatur, SHA-512 und Archivinhalt und führt den Manipulations-Selbsttest aus. Die Dateien liegen danach unter `.local/release/`.
3. Veröffentlichen:
   ```powershell
   npm run release -- --publish
   ```
   Setzt zusätzlich das annotierte Tag `vX.Y.Z`, pusht es (der Hook prüft erneut) und legt mit `gh` ein Vorab-Release mit Installer, ZIP, den SHA-256-Dateien, Manifest und öffentlichem Update-Schlüssel an.

Der Update-Schlüssel wird aus `KOALA_UPDATE_KEY_FILE` gelesen, Standard `.local/release-keys/update-private.pem`, und nie ausgegeben.

Die Workflows unter `.github/workflows/` starten nur noch von Hand (Actions → Workflow → Run workflow). [Desktop release](../.github/workflows/release.yml) ist die CI-Alternative für denselben Ablauf und nutzt das Secret der Umgebung `release`.

## Installer

`KoalaChat-Setup-x64.exe` entsteht beim Paketieren aus [desktop/native/setup.cs](../desktop/native/setup.cs) mit dem C#-Compiler von Windows, ohne weitere Werkzeuge. Ein Doppelklick installiert pro Benutzer nach `%LOCALAPPDATA%\Programs\KoalaChat`, legt Verknüpfungen in Startmenü und Desktop an, trägt KoalaChat unter „Installierte Apps“ ein und startet es. Eine installierte Kopie sucht selbst nach neuen GitHub-Releases (abschaltbar), prüft Signatur und SHA-512 des ZIP und ersetzt sich beim Beenden; das Profil bleibt. Das portable ZIP verweist nur auf die Release-Seite. Installationen bis 0.4.0 kennen den Updater nicht und brauchen einmal den neuen Installer. Das Manifest gilt standardmäßig 90 Tage; danach nimmt der Updater das Release nicht mehr an. Deinstallieren über „Installierte Apps“; das Profil unter `%APPDATA%` bleibt erhalten. `/silent`, `/dir=<Pfad>` und `/noshortcuts` dienen automatischen Prüfungen. Das ZIP bleibt als portable Variante und enthält genau einen Ordner.

Das Update-Manifest signiert weiterhin das ZIP; für den Installer gibt es die SHA-256-Datei.

## Schlüssel

| Schlüssel | Zweck | Privater Teil | Öffentlicher Teil |
| --- | --- | --- | --- |
| Update (Ed25519) | signiert `latest-manifest.json` | lokal beim Maintainer (Passwort-Manager, für Releases als Datei), zusätzlich Umgebungs-Secret `KOALA_UPDATE_PRIVATE_KEY_PEM` in `release` für die CI-Alternative | [release/update-public.pem](../release/update-public.pem) |
| Erweiterungskatalog (Ed25519) | signiert `extensions/extension-catalog.json` | nur offline beim Maintainer | [release/extension-catalog-public.pem](../release/extension-catalog-public.pem), im Paket als `extensions/catalog-public.pem` |

- Die Umgebung `release` akzeptiert nur Tags `v*`. Pull Requests und Branches erhalten das Secret nicht.
- Private Schlüssel nie committen, nie in Issues, Logs oder Chats einfügen. Nach dem Einrichten liegen sie nur im Passwort-Manager.
- **Rotation Update-Schlüssel:** neues Paar erzeugen, Secret ersetzen, `release/update-public.pem` tauschen und im Release-Text nennen. `verify-release.mjs` und `updater.cts` akzeptieren eine Liste vertrauenswürdiger Schlüssel; für einen Übergang beide öffentlichen Schlüssel verteilen.
- **Erweiterungskatalog neu signieren:** vor Ablauf (aktuell 3. März 2027) oder bei neuen Erweiterungsversionen mit höherer Revision:
  ```powershell
  node scripts/sign-extension-catalog.mjs <Revision> <Ablauf-ISO-8601> <privater-Schlüssel> extensions/extension-catalog.json
  ```
  Ein Wechsel des Katalogschlüssels braucht ein neues App-Release, weil der öffentliche Schlüssel im Paket steckt.

## Windows-Codesignatur

Noch offen. Ein selbstsigniertes Zertifikat hilft gegen SmartScreen nicht. Optionen für eine spätere Version:

- **Azure Trusted Signing**: Zertifikat und Schlüssel bleiben in Azure, Signierung per GitHub-Action mit OIDC, kein exportierbarer Schlüssel. Erfordert eine Identitätsprüfung.
- **SignPath Foundation**: kostenlos für Open-Source-Projekte nach Prüfung, Signierung über ihren CI-Dienst.
- Klassisches OV-/EV-Zertifikat auf Hardware-Token oder Cloud-HSM.

Bis dahin sind Prüfsumme und Ed25519-Manifest der Echtheitsnachweis.
