# Desktop-Release

## Ablauf

1. Version in `package.json` setzen (`X.Y.Z`) und `docs/release-notes/X.Y.Z.md` schreiben.
2. Lokal `npm run verify` mit Node aus `.node-version`.
3. Committen, pushen, dann taggen:
   ```powershell
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```
4. Der Workflow [Desktop release](../.github/workflows/release.yml) läuft in der GitHub-Umgebung `release`. Er prüft Tag und Version, baut das Windows-Paket mit `--production`, signiert das Update-Manifest, prüft Signatur, SHA-512 und Archivinhalt, führt den Manipulations-Selbsttest aus und veröffentlicht ein Vorab-Release mit ZIP, SHA-256-Datei, Manifest und öffentlichem Update-Schlüssel.

## Schlüssel

| Schlüssel | Zweck | Privater Teil | Öffentlicher Teil |
| --- | --- | --- | --- |
| Update (Ed25519) | signiert `latest-manifest.json` | Umgebungs-Secret `KOALA_UPDATE_PRIVATE_KEY_PEM` in `release`, Offline-Backup beim Maintainer | [release/update-public.pem](../release/update-public.pem) |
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
