# Externe Matrix-Testkonten

Dieser Ordner trennt getrackte Vorlagen von ungetrackten Zugangsdaten für externe Homeserver (z. B. den Server deines Kumpels).

## Einrichtung

1. Bearbeite die bereits angelegte lokale Datei `accounts.local.json` (Kopie von [accounts.example.json](accounts.example.json)) **oder** kopiere [accounts.example.csv](accounts.example.csv) nach `accounts.local.csv`.
2. Beliebige weitere Zugangsdaten, Token-Exports oder Recovery-Keys kannst du ebenfalls direkt hier oder im Unterordner `private/` ablegen.

## Git-Schutz (Whitelist in `.gitignore`)

In der [.gitignore](../../.gitignore) ist alles innerhalb von `/lab/external-accounts/*` standardmäßig **ignoriert** — mit Ausnahme von:

- `README.md`
- `*.example.*`

Damit können echte Passwörter, Access-Tokens oder Wiederherstellungsschlüssel (z. B. in `accounts.local.json`, `accounts.local.csv` oder `private/`) nicht versehentlich committet werden.

## Aktueller Hinweis zu externen Homeservern

KoalaChat unterstützt aktuell noch **kein** `/.well-known/matrix/client`-Auto-Discovery. Trage beim Login bzw. in `homeserverUrl` deshalb vorerst die **direkte HTTPS-URL des Homeservers** ein (z. B. `https://matrix.kumpel.de` statt nur `https://kumpel.de`, falls der Server Delegation nutzt).
