# Desktop-Release

## Ablauf (lokal)

Windows-x64-Releases entstehen lokal auf dem Windows-x64-Rechner des Maintainers; die macOS-arm64-Artefakte baut [macOS build](../.github/workflows/macos.yml) auf Apple-Silicon-Runnern. GitHub dient als Ablage für Tag und Release-Dateien.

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
4. macOS-Artefakte ergänzen: [macOS build](../.github/workflows/macos.yml) für `vX.Y.Z` starten (oder aus `main` nach Tag-Push), Artefakte laden (`KoalaChat-darwin-arm64.zip`, `.sha256`, sowie `whisper-cli-darwin-arm64.tar.gz` aus [Whisper macOS](../.github/workflows/whisper-macos.yml) bei Bedarf), das macOS-Update-Manifest signieren und alles mit `gh release upload vX.Y.Z ...` anhängen:
   ```powershell
   node scripts/sign-update-manifest.mjs --archive KoalaChat-darwin-arm64.zip --version X.Y.Z
   gh release upload vX.Y.Z KoalaChat-darwin-arm64.zip KoalaChat-darwin-arm64.zip.sha256 latest-manifest-darwin-arm64.json
   ```

Der Update-Schlüssel wird aus `KOALA_UPDATE_KEY_FILE` gelesen, Standard `.local/release-keys/update-private.pem`, und nie ausgegeben.

Die Workflows unter `.github/workflows/` starten nur noch von Hand (Actions → Workflow → Run workflow). [Desktop release](../.github/workflows/release.yml) ist die CI-Alternative für denselben Ablauf und nutzt das Secret der Umgebung `release`.

## Installer

`KoalaChat-Setup-x64.exe` entsteht beim Paketieren aus [desktop/native/setup.cs](../desktop/native/setup.cs) mit dem C#-Compiler von Windows, ohne weitere Werkzeuge. Ein Doppelklick installiert pro Benutzer nach `%LOCALAPPDATA%\Programs\KoalaChat`, legt Verknüpfungen in Startmenü und Desktop an, trägt KoalaChat unter „Installierte Apps“ ein und startet es. Eine installierte Kopie sucht selbst nach neuen GitHub-Releases (abschaltbar), prüft Signatur und SHA-512 des ZIP und ersetzt sich beim Beenden; das Profil bleibt. Das portable ZIP verweist nur auf die Release-Seite. Installationen bis 0.4.0 kennen den Updater nicht und brauchen einmal den neuen Installer. Das Manifest gilt standardmäßig 90 Tage; danach nimmt der Updater das Release nicht mehr an. Deinstallieren über „Installierte Apps“; das Profil unter `%APPDATA%` bleibt erhalten. `/silent`, `/dir=<Pfad>` und `/noshortcuts` dienen automatischen Prüfungen. Das ZIP bleibt als portable Variante und enthält genau einen Ordner.

Das Update-Manifest signiert weiterhin das ZIP; für den Installer gibt es die SHA-256-Datei. Ein gepackter Portable-Build schaltet auf lokalen Datenmodus um, sobald neben der ausführbaren Datei ein `data/`-Ordner oder eine `portable.flag`-Datei liegt.

Unter **macOS (arm64)** übernimmt [desktop/mac-update.cts](../desktop/mac-update.cts) die In-Place-Aktualisierung anhand von `latest-manifest-darwin-arm64.json` (Ed25519-Signatur + SHA-512), sofern das `.app`-Bundle beschreibbar ist und nicht unter `/AppTranslocation/` läuft. Andernfalls öffnet der Updater die Release-Seite im Browser.

## Schlüssel

| Schlüssel | Zweck | Privater Teil | Öffentlicher Teil |
| --- | --- | --- | --- |
| Update (Ed25519) | signiert `latest-manifest.json` | lokal beim Maintainer (Passwort-Manager, für Releases als Datei), zusätzlich Umgebungs-Secret `KOALA_UPDATE_PRIVATE_KEY_PEM` in `release` für die CI-Alternative | [release/update-public.pem](../release/update-public.pem) |
| Erweiterungskatalog (Ed25519) | signiert `extensions/extension-catalog.json` | nur offline beim Maintainer | [release/extension-catalog-public.pem](../release/extension-catalog-public.pem), im Paket als `extensions/catalog-public.pem` |

- Die Umgebung `release` akzeptiert nur Tags `v*`. Pull Requests und Branches erhalten das Secret nicht.
- Private Schlüssel nie committen, nie in Issues, Logs oder Chats einfügen. Nach dem Einrichten liegen sie nur im Passwort-Manager.
- **Rotation Update-Schlüssel:** neues Paar erzeugen, Secret ersetzen, `release/update-public.pem` tauschen und im Release-Text nennen. `verify-release.mjs` und `updater.cts` akzeptieren eine Liste vertrauenswürdiger Schlüssel; für einen Übergang beide öffentlichen Schlüssel verteilen.
- **Erweiterungskatalog neu signieren:** vor Ablauf (aktuell 30. Juni 2027) oder bei neuen Erweiterungsversionen mit höherer Revision:
  ```powershell
  node scripts/sign-extension-catalog.mjs <Revision> <Ablauf-ISO-8601> <privater-Schlüssel> extensions/extension-catalog.json
  ```
  Ein Wechsel des Katalogschlüssels braucht ein neues App-Release, weil der öffentliche Schlüssel im Paket steckt.

## Build-Provenance (GitHub Artifact Attestations)

Die CI-Workflows [macOS build](../.github/workflows/macos.yml), [Whisper macOS](../.github/workflows/whisper-macos.yml) sowie die CI-Release-Alternative [Desktop release](../.github/workflows/release.yml) erzeugen für ihre gebauten Artefakte kryptographische SLSA-Build-Provenance-Attestierungen über `actions/attest-build-provenance` (Sigstore/OIDC).

Heruntergeladene CI-Artefakte lassen sich mit der GitHub CLI prüfen:

```powershell
gh attestation verify <Datei> --repo Shik3i/KoalaChat
```

Hinweis zur Abgrenzung: Lokale Windows-Releases über `npm run release` entstehen auf dem Rechner des Maintainers und werden durch das Ed25519-signierte `latest-manifest.json` sowie SHA-512-/SHA-256-Prüfsummen abgesichert; GitHub Artifact Attestations liegen ausschließlich für Artefakte vor, die in den genannten GitHub-Actions-Workflows gebaut wurden.

## So prüfst du ein Release

1. **SHA-256 / SHA-512 prüfen:** Vergleiche den Hash der heruntergeladenen Datei mit `.sha256` bzw. dem Feld `sha512` in `latest-manifest.json`.
2. **Manifest-Signatur prüfen:** `node scripts/verify-release.mjs` bzw. Ed25519-Signatur gegen [release/update-public.pem](../release/update-public.pem) validieren. Neue Manifeste tragen zusätzlich den Hinweis `commit` (rückwärtskompatibel außerhalb der v1-Signaturfelder; im Paket zusätzlich in `resources/app/build-info.json` und im Diagnosebericht enthalten).
3. **CI-Attestation prüfen (falls über GitHub Actions gebaut):** `gh attestation verify <Datei> --repo Shik3i/KoalaChat`.
4. **Grenze:** Reproduzierbare Binär-Hashes liefert ein Electron-Build ohne identische Build-Umgebung nicht. Die In-App-Versionszeile in den Einstellungen dient der Transparenz und ist keine eigene Sicherheitsgrenze.

## Windows-Codesignatur

Noch offen. Ein selbstsigniertes Zertifikat hilft gegen SmartScreen nicht. Optionen für eine spätere Version:

- **Azure Trusted Signing**: Zertifikat und Schlüssel bleiben in Azure, Signierung per GitHub-Action mit OIDC, kein exportierbarer Schlüssel. Erfordert eine Identitätsprüfung.
- **SignPath Foundation**: kostenlos für Open-Source-Projekte nach Prüfung, Signierung über ihren CI-Dienst.
- Klassisches OV-/EV-Zertifikat auf Hardware-Token oder Cloud-HSM.

Bis dahin sind Prüfsumme und Ed25519-Manifest der Echtheitsnachweis.
