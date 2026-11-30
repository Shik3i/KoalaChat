# Externe Matrix-Testkonten

Dieser Ordner trennt getrackte Vorlagen von ungetrackten Zugangsdaten für externe Homeserver.

## Einrichtung

1. Bearbeite die lokale Datei `accounts.local.json` (Kopie von [accounts.example.json](accounts.example.json)) **oder** nutze `accounts.local.csv` (Kopie von [accounts.example.csv](accounts.example.csv)).
2. Beliebige weitere Zugangsdaten, Token-Exports oder Recovery-Keys kannst du ebenfalls direkt hier oder im Unterordner `private/` ablegen.

## Git-Schutz (Whitelist in `.gitignore`)

In der [.gitignore](../../.gitignore) ist alles innerhalb von `/lab/external-accounts/*` standardmäßig **ignoriert** — mit Ausnahme von:

- `README.md`
- `*.example.*`

Damit können echte Servernamen, Konten, Passwörter, Access-Tokens oder Wiederherstellungsschlüssel nicht versehentlich committet werden.

## Live-Test gegen externe Accounts ausführen

```powershell
npm run build
npm run test:external
# Optional: alle 4 Konten (Gruppenchat) bzw. expliziter Logout + Profilbereinigung:
npm run test:external -- --all-accounts
npm run test:external -- --logout
```

`scripts/test-external.mjs` liest `accounts.local.json`, nutzt standardmäßig zwei persistente Electron-Profile unter `.local/external-profiles/` (um Server-Login-Rate-Limits zu schonen) und prüft E2EE-Direktchat, Markdown/Spoiler, Antworten/Bearbeiten, verschlüsselte Bilder sowie das Aufteilen langer Nachrichten. Mit `--all-accounts` wird zusätzlich ein Gruppenchat über 4 Konten getestet; `--logout` meldet die gespeicherten Test-Sitzungen danach ab und löscht `.local/external-profiles/`.
