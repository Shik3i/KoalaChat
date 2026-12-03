# Externe Matrix-Testkonten

Dieser Ordner trennt getrackte Vorlagen von ungetrackten Zugangsdaten für externe Homeserver.

## Einrichtung

1. Kopiere [accounts.example.json](accounts.example.json) nach `accounts.local.json` und fülle die lokalen Testdaten aus. Das Skript verwendet den ersten Eintrag unter `servers` und braucht dort mindestens zwei Konten mit gesetztem Passwort. `--all-accounts` und `--group-calls-only` brauchen vier Konten.
2. Beliebige weitere Zugangsdaten, Token-Exports oder Recovery-Keys kannst du ebenfalls direkt hier oder im Unterordner `private/` ablegen.

## Git-Schutz (Whitelist in `.gitignore`)

In der [.gitignore](../../.gitignore) ist alles innerhalb von `/lab/external-accounts/*` standardmäßig **ignoriert** — mit Ausnahme von:

- `README.md`
- `*.example.*`

Die Ignore-Regeln erfassen die lokalen Kontendateien. Die freigegebenen Beispielpfade müssen Platzhalter enthalten.

## Live-Test gegen externe Accounts ausführen

```powershell
npm run build
npm run test:external
# Optional: alle 4 Konten (Gruppenchat) bzw. expliziter Logout + Profilbereinigung:
npm run test:external -- --all-accounts
npm run test:external -- --calls --all-accounts
npm run test:external -- --group-calls-only
npm run test:external -- --logout
```

`scripts/test-external.mjs` liest `accounts.local.json`, nutzt standardmäßig zwei persistente Electron-Profile unter `.local/external-profiles/` (um Server-Login-Rate-Limits zu schonen) und prüft E2EE-Direktchat, Markdown/Spoiler, Antworten/Bearbeiten, verschlüsselte Bilder sowie das Aufteilen langer Nachrichten. Mit `--all-accounts` wird zusätzlich ein Gruppenchat über 4 Konten getestet; `--logout` meldet die gespeicherten Test-Sitzungen danach ab und löscht `.local/external-profiles/`.

`--calls` prüft beidseitige Medienübertragung in 1:1-Anrufen mit simuliertem Mikrofon, simulierter Kamera und synthetischer Bildschirmfreigabe. Zusammen mit `--all-accounts` prüft der Lauf auch einen Dreier-Gruppenanruf sowie Verlassen und erneutes Beitreten. `--group-calls-only` führt nur den Gruppenpfad aus. Alle Testfenster sind stumm. Mit `KOALA_TEST_EXTENSION_UPSTREAMS=1` installiert der Lauf bei Bedarf die OCR-Erweiterung von den Upstream-Quellen und prüft die Texterkennung auf dem entschlüsselten Live-Bild. Eine vorher nicht installierte OCR-Erweiterung wird danach wieder entfernt.
