# Audit: Extension-Logik, Updates, Downloads, Schnittstelle & Modbarkeit

Datum: 29. Dezember 2026 · Stand: `main` (`0.14.2` + Änderungen im Arbeitsbaum)

Dieser Bericht prüft die Erweiterungs-Architektur (`desktop/extension-*.cts`, `desktop/main.cts`, `src/extension-host.ts`, `src/extensions/`), zeigt konkrete Schwachstellen bei Updates, Downloads und Schnittstellen auf und bewertet den besten Weg zu sicherer Community-Modbarkeit.

---

## 1. Befunde nach Schweregrad

| ID | Schwere | Datei(en) | Befund | Empfehlung |
| :--- | :--- | :--- | :--- | :--- |
| **E-01** | Hoch | `desktop/main.cts` (`extensions:update`, Z. 473–521) | **Mini-LLM wird bei Katalog-Updates ignoriert.** Nur `nextWhisper` und `nextOcr` werden neu erzeugt und aktualisiert; `miniLlm` bleibt auch bei neuer signierter Revision unverändert. | `miniLlm`-Versionsvergleich, Instanz-Wechsel und optionalen Update-Hinweis ergänzen (laufenden Prozess vorher sauber stoppen). |
| **E-02** | Hoch | `desktop/extension-download.cts` | **Downloads ohne Resume, Retry oder Chunk-Timeout.** Ein kurzer Verbindungsabbruch bei 575 MB (`turbo`) oder 1,1 GB (`Qwen3-1.7B`) startet bei 0 %. Zudem erlaubt `officialAsset()` genau *eine* starre Redirect-Origin (`https://us.aws.cdn.hf.co`), obwohl Hugging Face LFS/Xet-CDNs wechseln kann. | Chunk-Idle-Timeout (z. B. 30 s), Resume über `.part`-Datei + HTTP-`Range`-Header (nur mit `ETag`/Size-Prüfung + finalem SHA-256), exponentielles Retry (max. 3×) und explizite Allowlist zulässiger HTTPS-CDN-Origins. |
| **E-03** | Hoch | `desktop/extension-catalog.cts` (`verifyCatalog`) | **Hardcodiertes 2-Element-Schema** (`extensions.length !== 2` für `[whisper, ocr]`). Jedes neue optionale Paket (z. B. Schriften, RNNoise, Emoji-Stile) erfordert bisher Sonder-Felder auf Root-Ebene (`macWhisper`, `miniLlm`) und eine neue App-Version. | Schema v2 einführen: generisches `packages[]`-Array (mit `id`, `kind`, `platform`, `version`, `license`, `files[]`, `models[]`) — strikte Host-, Größen- und SHA-256-Validierung pro `kind`. |
| **E-04** | Mittel | `desktop/extension-download.cts`, `desktop/whisper-extension.cts`, `desktop/mini-llm-extension.cts` | **Keine Speicherplatz-Vorabprüfung (`statfs`) & grobes Fortschritts-Feedback.** Bei voller Platte bricht ein 1-GB-Download erst spät ab. Die UI zeigt nur eine `<progress>`-Leiste ohne MB/s oder Restzeit. | Vor Download `statfs` prüfen (`requiredBytes * 1.25` frei?) und strukturierte Fortschrittsevents `{ received, total, bytesPerSec }` an den Renderer senden. |
| **E-05** | Mittel | `src/extension-host.ts` | **Begrenzte Andockpunkte & fehlende `apiVersion`.** Aktuell gibt es nur `messageActions`, `pasteHandlers`, `commands`. Es fehlen `composerActions`, deklarative `assetPacks` (Schriften/Themes/Sounds/Snippets) und `onEnable`/`onDisable`-Hooks. | `apiVersion: 1` (optional abwärtskompatibel), `composerActions`, `onEnable`/`onDisable` und deklaratives `assetPack`-Manifest ergänzen — ohne fremden JS-Code auszuführen! |
| **E-06** | Mittel | `src/settings.ts`, `desktop/main.cts` | **Kein Changelog-/Größen-Preview vor Extension-Updates** und kein stiller Update-Check (nur Badge „Update verfügbar“). Download bleibt immer expliziter Nutzerklick. | Update-Check von Download trennen: `extensions:check` (nur Katalog-Signatur + Metadaten) und `extensions:apply` (nur auf Klick). |
| **E-07** | Mittel | `src/extensions/` | **Nur 1 mitgelieferte Renderer-Erweiterung (`qr-code`).** Das neue Schriften-Paket (`accessibility-fonts`, siehe Option C) dient ab sofort als zweite Referenzvorlage für große optionale Asset-Pakete nach neuer Richtlinie. | Weitere optionale Pakete (z. B. `rnnoise`, `emoji-packs`) exakt nach demselben Muster aufbauen. |
| **E-08** | Niedrig | `desktop/main.cts` (`extensions:update`, Z. 475) | `extensions:update` ruft `ocrPreference()` als Sperrprüfung auf — ein verstecktes Coupling zum OCR-Pfad. | Explizite Hilfsfunktion `assertUnlockedProfile()` verwenden. |

---

## 2. Modbarkeit-Strategie (sicher vs. riskant)

| Ebene | Beispiel | Sicherheit | Empfehlung |
| :--- | :--- | :--- | :--- |
| **Deklarative Asset-Packs** | Themes, Custom CSS Vars, Schriften (OFL-1.1), Sound-Packs, Emoji-Sets, Slash-Snippets, Modell-Metadaten | **Sehr hoch** (kein ausführbarer Code, nur Schema + SHA-256 + Lizenz) | **Sofort als primärer Community-Standard ausbauen.** Deckt ~80 % der Modding-Wünsche ab. |
| **Mitgelieferte Renderer-Extensions** | `qr-code`, `accessibility-fonts` (`src/extensions/<id>/`) | **Hoch** (Review im Repo, enger `ExtensionContext`, kein Netz/Send/Keys) | **Für Core- & Community-PRs weiterführen.** Anleitung in [`docs/community-extensions.md`](community-extensions.md). |
| **Isolierte native Binärpakete** | Whisper, OCR (WASM), Mini-LLM | **Hoch mit Sandbox** (AppContainer / `sandbox-exec` / SHA-256 / signierter Katalog) | **Nur für kuratierte, signierte Pakete.** |
| **Dynamische JS-/Drittanbieter-Plugins** | Beliebiges nachladbares JavaScript im Renderer | **Kritisch** (voller Zugriff auf entschlüsselte Nachrichten/DOM/UI) | **Weiterhin nicht erlauben**, bis eine echte Sandbox (z. B. QuickJS/WASM-Host mit explizitem Permission-Dialog) entworfen und auditiert wurde. |

---

## 3. Phasenplan für den Extension-Ausbau

1. **Phase A (Quick Wins):** `assertUnlockedProfile()`, `miniLlm`-Update-Pfad in `extensions:update`, `apiVersion` + `onEnable`/`onDisable` + `composerActions` in `ExtensionHost`, Vorab-Speicherplatzprüfung (`statfs`).
2. **Phase B (Download-Robustheit):** `.part`-Resume per HTTP `Range`, 3× Retry mit Backoff, Chunk-Idle-Timeout, CDN-Origin-Allowlist, strukturierte MB/s-Fortschrittsdaten.
3. **Phase C (Katalog Schema v2):** Generisches `packages[]`-Format inkl. Lizenzfeld, Changelog-Zeile, `extensions:check` vs. `extensions:apply` und deklarativer Community-Asset-Pack-Importer (JSON/ZIP mit Lizenz- & Hash-Prüfung).
4. **Phase D (Langfristig / nach 1.0):** Evaluierung einer isolierten WASM-/QuickJS-Sandbox für echte Drittanbieter-Logik-Plugins mit feingranularen Berechtigungen.
