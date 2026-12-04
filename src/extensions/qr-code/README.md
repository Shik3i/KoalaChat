# QR-Codes – Beispielerweiterung

Diese Erweiterung ist die **Vorlage** für mitgelieferte KoalaChat-Erweiterungen. Wer eine neue Erweiterung baut – Mensch oder Agent –, kopiert diesen Ordner, liest diese Datei einmal von oben nach unten und hält sich an die Regeln am Ende.

## Was sie kann

| Wo | Aktion | Ergebnis |
|---|---|---|
| Kontextmenü einer Textnachricht | **QR-Code erzeugen** | Code für den ersten Link der Nachricht, sonst für den Text. Bild kopieren, als PNG speichern, Text kopieren. |
| Kontextmenü einer Bildnachricht | **QR-Code lesen** | Inhalt des Codes: Link öffnen (nach Bestätigung), in den Entwurf, kopieren. |
| Eingabefeld, Strg+V mit einem Bild | Bild enthält einen QR-Code | Inhalt wird angezeigt statt das Bild anzuhängen. „Bild trotzdem anhängen“ bleibt möglich. Bilder ohne Code werden wie gewohnt angehängt. |
| Befehlspalette (Strg+P) | **QR-Code aus Text erzeugen** | Eingabefeld mit Live-Vorschau. |
| Befehlspalette | **QR-Code aus der Zwischenablage lesen** | Liest einen kopierten Screenshot. |
| Geräteverifizierung | Bild mit Strg+V einfügen | Liest den Matrix-Verifizierungscode der anderen Sitzung (im Verifizierungsdialog selbst, siehe `src/device-verification.ts`). |

Alles läuft lokal. Erzeugt wird mit `qrcode`, gelesen mit `jsqr` – beide sind seit der Geräteverifizierung Teil von KoalaChat. Es gibt keinen Netzwerkzugriff.

## Dateien

| Datei | Inhalt |
|---|---|
| [`index.ts`](index.ts) | Die Erweiterung: ein `KoalaExtension`-Objekt mit Kontextmenü-Aktionen, Einfüge-Handler und Befehlen. Nur UI-Fluss. |
| [`qr.ts`](qr.ts) | Reine Logik ohne Oberfläche: Text auswählen, Größe prüfen, zeichnen, lesen, einordnen. Unit-getestet in `test/qr-extension.spec.ts`. |
| `README.md` | Diese Anleitung. |

Registriert wird die Erweiterung in [`src/extensions/index.ts`](../index.ts). Die Schnittstelle steht in [`src/extension-host.ts`](../../extension-host.ts), das Panel in [`src/extension-panel.ts`](../../extension-panel.ts). Texte liegen unter `extQr.*` in `locales/de.json` und `locales/en.json`, Styles unter „Extension panel“ in `src/style.css`.

## Aufbau einer Erweiterung

```ts
export const myExtension: KoalaExtension = {
  id: "my-extension",            // a–z, 0–9, "-"; zugleich Schlüssel der Einstellung
  name: () => t("extMy.name"),   // Funktionen, damit ein Sprachwechsel sofort wirkt
  description: () => t("extMy.description"),
  docsUrl: "https://github.com/Shik3i/KoalaChat/blob/main/src/extensions/my-extension/README.md",
  enabledByDefault: false,       // neue Erweiterungen im Zweifel aus
  messageActions: [{ id, label, appliesTo(message), run(message, context) }],
  pasteHandlers: [{ id, accepts(file), handle(file, context) /* "consumed" | "pass" */ }],
  commands: [{ id, label, hint, keywords, run(context) }],
};
```

### Andockpunkte

- **`messageActions`** – Einträge im Kontextmenü einer Nachricht. `appliesTo` läuft bei jedem Öffnen des Menüs und muss billig sein. Die Erweiterung sieht nur `id`, `roomId`, entschlüsselten Text und bei Bildern `image.load()` – nie Absender-Schlüssel, Raumzustand oder den Connector.
- **`pasteHandlers`** – sehen eingefügte Dateien zuerst. `"consumed"` heißt: die Erweiterung hat übernommen, die Datei wird nicht angehängt. `"pass"` lässt KoalaChat normal weitermachen. Nur übernehmen, wenn wirklich etwas Passendes gefunden wurde.
- **`commands`** – Einträge in der Befehlspalette.

### Was der Kontext erlaubt (`ExtensionContext`)

`status`, `copyText`, `copyImage`, `readClipboardImage`, `download`, `insertDraft`, `attachFile`, `openLink`, `showPanel`. Jede Methode ist die Folge eines Klicks der Person. `openLink` öffnet nur http(s) und fragt vorher mit der vollen Adresse nach. Es gibt bewusst keine Methode zum Senden von Nachrichten, keinen Netzwerkzugriff und keinen Zugriff auf Schlüssel oder Konten.

## Regeln für neue Erweiterungen

1. **Nichts ohne Klick.** Keine automatischen Aktionen nach außen: nichts senden, nichts öffnen, nichts kopieren, ohne dass die Person es auslöst.
2. **Lokal bleiben.** Keine neuen Netzwerkverbindungen. Braucht eine Idee doch Netz, ist sie keine Erweiterung, sondern ein Kernfeature mit eigener Prüfung und Eintrag in der Netzwerkdokumentation.
3. **Logik von Oberfläche trennen** wie `qr.ts` und `index.ts`, und die Logik mit Unit-Tests abdecken.
4. **Eingaben begrenzen.** Bildgrößen und Formate prüfen wie `readQrCode` (gleiche Grenzen wie die Geräteverifizierung), Textlängen begrenzen.
5. **Inhalte als DOM bauen,** nie HTML-Strings aus Nachrichten einsetzen. `textContent` statt `innerHTML`.
6. **Beide Sprachen pflegen** und Funktionen statt fester Strings für Namen und Beschriftungen verwenden.
7. **Barrierefreiheit:** Canvas-Bilder bekommen `role="img"` und `aria-label`, Panels geben den Fokus zurück, Aktionen sind Buttons.
8. **Fehler melden, nicht werfen:** Der Host fängt Ausnahmen ab und zeigt sie in der Statuszeile. Erwartbare Fälle („kein QR-Code gefunden“) selbst sauber melden.

## Prüfen

```powershell
npm run build
npx playwright test test/qr-extension.spec.ts
```

`test/qr-extension.spec.ts` prüft Textauswahl, Größengrenze und Einordnung (Link, Text, Matrix-Verifizierung). Der Ablauf in der App – Code aus einer Nachricht erzeugen, als Bild kopieren, aus der Zwischenablage zurücklesen – läuft in `test/llm-collab-and-ux.spec.ts` (braucht `npm run build`).
