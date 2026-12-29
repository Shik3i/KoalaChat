# Community-Erweiterungen entwickeln

Diese Anleitung richtet sich an Entwicklerinnen, Entwickler und Coding-Agents, die **Erweiterungen, Theme-/Schrift-/Sound-Packs oder optionale Modell-Pakete** für KoalaChat beisteuern möchten.

> **Grundregel:** KoalaChat lädt **keinen** unsignierten Drittanbieter-JavaScript-Code zur Laufzeit nach. Erweiterungen werden entweder **deklarativ** (reine Daten/Assets), als **mitgelieferte Renderer-Erweiterung per Pull Request** oder als **prüfsummengeprüftes, signiertes Paket** über den Erweiterungskatalog eingebunden.

---

## 1. Welche Art von Erweiterung passt zu deiner Idee?

| Art | Geeignet für | Wo im Repo | Download-Art |
| :--- | :--- | :--- | :--- |
| **Renderer-Erweiterung** (TypeScript, ohne fremde Binaries) | Kontextmenü-Aktionen, Paste-Handler, Befehlspaletten-Befehle, lokale Helfer | `src/extensions/<id>/` | Mit der App geliefert, Opt-in in *Einstellungen → Erweiterungen* |
| **Optionale Asset-/Schrift-/Modell-Erweiterung** (große Dateien) | Schriftpakete (z. B. Atkinson Hyperlegible, OpenDyslexic), KI-/Audio-Modelle, Emoji-Sets, Übersetzungsmodelle | Adapter in `src/extensions/<id>/` + Katalog-Eintrag in `extensions/catalog.json` | Getrennt, Opt-in, Größe + SHA-256 + Lizenztext beiliegend |
| **Deklaratives Design-/Sound-Pack** | Farbpaletten, Design-Packs, eigene Sounds, Slash-Snippets | *Einstellungen → Aussehen / Erweiterungen* | Exportierbares JSON, kein ausführbarer Code |

---

## 2. Schnellstart: Neue Renderer-Erweiterung in 5 Schritten

Referenzvorlagen:
- [`src/extensions/qr-code/`](../src/extensions/qr-code/README.md) (Kontextmenü + Paste + Befehle)
- [`src/extensions/accessibility-fonts/`](../src/extensions/accessibility-fonts/README.md) (Vorlage für große optionale Asset-Pakete nach neuer Richtlinie)

1. **Ordner anlegen:** `src/extensions/<deine-id>/`
   - Erlaubte ID: `^[a-z0-9-]{2,40}$` (Kleinbuchstaben, Ziffern, Bindestrich).
2. **Reine Logik trennen:**
   - `logic.ts` (ohne DOM, damit sie direkt in Node/Playwright unit-getestet werden kann)
   - `index.ts` (exportiert ein `KoalaExtension`-Objekt)
   - `README.md` (Funktion, Dateien, Grenzen, Testbefehl)
3. **Schnittstelle implementieren (`src/extension-host.ts`):**

```ts
import type { KoalaExtension } from "../../extension-host";
import { t } from "../../i18n";

export const myExtension: KoalaExtension = {
  id: "my-extension",
  name: () => t("extMy.name"),               // immer Funktionen für Live-Sprachwechsel
  description: () => t("extMy.description"),
  capabilities: ["no-network", "no-send", "no-keys"],
  docsUrl: "https://github.com/Shik3i/KoalaChat/blob/main/src/extensions/my-extension/README.md",
  enabledByDefault: false,                   // neue Erweiterungen standardmäßig aus
  messageActions: [
    {
      id: "do-something",
      label: () => t("extMy.action"),
      appliesTo: (msg) => Boolean(msg.body.trim()),
      run: (msg, ctx) => {
        ctx.insertDraft(msg.body);
        ctx.status(t("extMy.done"), "success");
      },
    },
  ],
};
```

Verfügbare Andockpunkte (`apiVersion: 1`):
- `messageActions`: Einträge im Nachrichten-Kontextmenü (`appliesTo(msg)` muss synchron und günstig sein).
- `pasteHandlers`: Dateien beim Einfügen verarbeiten (`"consumed"` oder `"pass"`).
- `commands`: Einträge in der Befehlspalette (`Strg+P`).
- `composerActions`: Einträge im Composer-Aktionsmenü (`#composer-options`).
- `onEnable(context)` / `onDisable(context)`: optionale Lifecycle-Hooks beim Ein-/Ausschalten in den Einstellungen.

Außerdem stehen für datengetriebene Community-Beiträge **deklarative Asset-Packs** ([`src/asset-pack.ts`](../src/asset-pack.ts), `validateAssetPack`: Theme-Tokens `--koala-*`, Slash-Snippets, max. 256 KiB, Pflichtlizenz) und das **Katalog-Schema v2** ([`desktop/extension-catalog.cts`](../desktop/extension-catalog.cts), generisches `packages[]` + `extensions:check`/`extensions:apply`) bereit.

4. **Registrieren & lokalisieren:**
   - In [`src/extensions/index.ts`](../src/extensions/index.ts) in `bundledExtensions` eintragen.
   - Alle sichtbaren Strings sowohl in `locales/de.json` als auch in `locales/en.json` pflegen.
5. **Testen & prüfen:**
   - Unit-Test unter `test/<deine-id>.spec.ts` anlegen.
   - `git diff --check`, `npm run typecheck`, `npm run build` und `npx playwright test test/<deine-id>.spec.ts` ausführen.

---

## 3. Was deine Erweiterung darf (`ExtensionContext`)

| Methode | Wirkung |
| :--- | :--- |
| `status(text, kind?)` | Kurze Statuszeile / Toast unter dem Eingabefeld |
| `copyText(text)` | Text in die Zwischenablage kopieren |
| `copyImage(png)` / `readClipboardImage()` | PNG-Bild in/aus Zwischenablage (Desktop) |
| `download(name, bytes)` | Speichern-Dialog öffnen |
| `insertDraft(text)` | Text in den Entwurf einfügen (**sendet nie!**) |
| `attachFile(file)` | Datei an den Entwurf anhängen (**sendet nie!**) |
| `openLink(url)` | `http(s)`-Link nach Sicherheitsprüfung & Bestätigung öffnen |
| `showPanel({ title, body, actions })` | Themed Dialog-Panel mit Fokus-Rückgabe |

**Bewusst nicht verfügbar:** Matrix-Connector, Kryptoschlüssel, automatisches Senden, direkte Netzwerkaufrufe, Node-APIs, Dateisystem-Zugriff.

---

## 4. Richtlinie für große optionale Pakete (Assets, Schriften, Modelle)

Gemäß [`AGENTS.md`](../AGENTS.md) und [`extensions/README.md`](../extensions/README.md):

1. **Nicht fest ins Haupt-Repo oder den Installer legen.**
2. **Offizielle Upstream-Quelle pinnen** (exakter Git-Commit / Release-Tag, keine `latest`-URLs).
3. **Dateigröße & SHA-256-Prüfsumme** im Katalog hinterlegen.
4. **Lizenz- und Copyright-Texte** (z. B. `OFL-1.1`, `Apache-2.0`, `MIT`) mitliefern und im `README.md` nennen.
5. **Opt-in Aktivierung** — Standardzustand ist immer *deaktiviert*.
6. **Sicheres DOM-Rendering:** Nie `innerHTML` mit fremden/Nachrichten-Inhalten; immer `textContent` / DOM-APIs.
7. **Eingaben validieren:** Dateigrößen, MIME-Typen, Abmessungen und Textlängen strikt begrenzen.

---

## 5. Checkliste für einen Pull Request

- [ ] Keine Zugangsdaten, Keys, großen Binärdateien oder unlizenzierten Assets im Diff
- [ ] `enabledByDefault: false` (außer ausdrücklich anders abgestimmt)
- [ ] `capabilities` ehrlich deklariert (`no-network`, `no-send`, `no-keys`)
- [ ] Texte in `locales/de.json` **und** `locales/en.json`
- [ ] `README.md` im Erweiterungsordner mit Lizenzhinweis
- [ ] Unit-Tests unter `test/` grün + `npm run typecheck` + `npm run build`
- [ ] Barrierefreiheit geprüft (Tastaturbedienung, `aria-label`, `role="img"` für Canvas, Fokus-Rückgabe)
