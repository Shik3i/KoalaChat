import { getLocale, t } from "./i18n";
import type { Platform, UpdateState } from "./platform";
import {
  checkForUpdateNow,
  describeUpdateState,
  getUpdateState,
  installUpdateNow,
  updateActionLabel,
  watchUpdates,
} from "./updates";

export type ChangelogEntry = {
  version: string;
  date: string;
  items: { de: string[]; en: string[] };
};

/** Concise highlights shown automatically after an update and on demand from Settings. */
export const changelogEntries: readonly ChangelogEntry[] = [
  {
    version: "0.18.3",
    date: "2027-01-01",
    items: {
      de: [
        "**Keine flackernden Terminal-Fenster mehr bei „Geschwindigkeit testen“:** Der Ollama-Autostart prüft zuerst, ob Ollama schon erreichbar ist, und startet `ollama serve` sonst ohne Konsole statt als losgelösten Prozess (gemessen: 0 statt 37 aufblitzende Fenster).",
      ],
      en: [
        "**No more flickering terminal windows on “Test speed”:** the Ollama autostart first checks whether Ollama is already reachable and otherwise starts `ollama serve` without a console instead of detached (measured: 0 instead of 37 flashing windows).",
      ],
    },
  },
  {
    version: "0.18.2",
    date: "2027-01-01",
    items: {
      de: [
        "**Ollama startet bei Bedarf selbst:** Lehnt die Standardadresse `127.0.0.1:11434` die Verbindung ab, startet KoalaChat `ollama serve` im Hintergrund und wiederholt die Anfrage. Andere Server werden nie gestartet.",
        "**Embeddings und Kleinigkeiten:** Embedding-Anfragen zeigen dieselbe verständliche Fehlermeldung, Tippfehler „Prüfsumme“ korrigiert.",
      ],
      en: [
        "**Ollama starts on demand:** if the default address `127.0.0.1:11434` refuses the connection, KoalaChat launches `ollama serve` in the background and retries. Other servers are never started.",
        "**Embeddings and small fixes:** embedding requests show the same clear error message; fixed a typo in the update checksum message.",
      ],
    },
  },
  {
    version: "0.18.1",
    date: "2027-01-01",
    items: {
      de: [
        "**Ordner-Auswahl in der Seitenleiste** ragt nicht mehr rechts über den Rand hinaus.",
        "**KI-Assistent:** Statt nur „fetch failed“ erscheint eine verständliche Meldung mit Adresse und Ursache, wenn der lokale KI-Server (z. B. Ollama) nicht erreichbar ist.",
      ],
      en: [
        "**Folder filter in the sidebar** no longer overflows the right edge.",
        "**AI assistant:** instead of a bare “fetch failed”, a clear message with address and cause appears when the local AI server (e.g. Ollama) is unreachable.",
      ],
    },
  },
  {
    version: "0.18.0",
    date: "2026-12-31",
    items: {
      de: [
        "**Aufgeräumtes Raum-Menü ohne Scrollbar:** Hauptansicht klar gegliedert (Primäraktionen, Organisation, 2×2-`LESESTATUS`-Raster, Gefahrenzone) mit zwei eigenen Unteransichten für **Raum-Einstellungen** (inkl. Stummschalt-Chips & rahmenlosem Keyword-Filter) und **Darstellung & Export** (Avatar, Hintergrundbild und alle 4 Export-Formate gebündelt). Volle Tastaturbedienung (`ArrowUp`/`ArrowDown`/`ArrowLeft`/`Escape`).",
        "**Bulletproof Icon-System & keine doppelten Icons:** Alle fehlenden SVGs ergänzt (`stats`, `filter`, `video`, `bot`, `globe`, `qr`, `play`, `more`, `sliders`, `palette`, `user-circle`, `code`, `external`, `chevron-*`), defensive `--icon: none`-Absicherung gegen gefüllte Quadrate, eigenes **Sprachwelle-zu-Text**-Icon für Speech-to-Text (`#dictate-draft`) getrennt vom Mikrofon für Sprachnachrichten (`#record-voice`), einheitliche Strichstärke (`1.8`) und automatischer Test `test/icon-integrity.spec.ts`.",
        "**Einheitliche Form-Controls & ruhigere Einstellungen:** Alle 81 `<select>`-Boxen mit CSP-sicherem Chevron, `padding-right` und sauberer Ausrichtung; Suchmodus-Hinweis direkt als kurzer Platzhalter ins Suchfeld integriert; falsch einsortierte Optionen aus **Sicherheit & Geräte** an ihre logischen Plätze verschoben (**Darstellung**, **Bedienung**, **Benachrichtigungen**, **Sprache & Video**); durchgestrichene `<legend>`-Trennlinien behoben.",
        "**Kontextmenü, KI-Panel & Detail-Politur:** Kontextmenü mit Icons für alle Aktionen, klaren Trennern und Gefahrenaktionen am Ende; Koala-Avatar im KI-Panel überdeckt den Titel nicht mehr; `#llm-settings-dialog` verbreitert & bündig ausgerichtet; kompaktes einzeiliges Klartext-Warnbanner; Schloss-Icon wechselt bei unverschlüsselten Räumen auf offenes Warn-Schloss; Toast weicht KI-Panel und Composer aus; alle rohen `×`/`▶`/`⋯`/`✓`-Buttons durch SVGs ersetzt.",
        "**Info- & Update-Dialog:** Neues About-/Update-Modal mit Versions-Changelog, Live-Update-Steuerung und sanften Pop-In/Out-Animationen.",
      ],
      en: [
        "**Streamlined room menu without scrollbars:** main view neatly grouped (primary actions, organization, compact 2×2 `READ STATUS` grid, danger zone) with two dedicated sub-views for **Room settings** (including mute chips & borderless keyword filter) and **Appearance & export** (avatar, wallpaper, and all 4 export formats in one place). Full keyboard support (`ArrowUp`/`ArrowDown`/`ArrowLeft`/`Escape`).",
        "**Bulletproof icon system & zero duplicate icons:** added all missing SVGs (`stats`, `filter`, `video`, `bot`, `globe`, `qr`, `play`, `more`, `sliders`, `palette`, `user-circle`, `code`, `external`, `chevron-*`), defensive `--icon: none` guard against solid squares, dedicated **waveform-to-text** icon for dictation (`#dictate-draft`) distinct from the voice-message mic (`#record-voice`), unified `1.8` stroke weight, and automated `test/icon-integrity.spec.ts`.",
        "**Unified form controls & cleaner Settings:** all 81 `<select>` controls styled with a CSP-safe chevron and clean spacing; search-mode hint moved inside the `#settings-search` placeholder; misplaced options moved out of **Security & devices** to their natural pages (**Appearance**, **Behavior**, **Notifications**, **Voice & Video**); fixed `<legend>` border strikethrough in Notifications.",
        "**Context menu, AI panel & final polish:** every context menu action now has a distinct icon with grouped dividers and destructive items at the bottom; AI panel koala avatar no longer overlaps the heading; wider `#llm-settings-dialog` with baseline-aligned buttons; compact single-line plaintext warning banner; unlocked amber padlock for unencrypted rooms; toast clears warning banners, composer toolbar, and AI panel; raw `×`/`▶`/`⋯`/`✓` glyphs replaced with crisp SVGs.",
        "**About & Update modal:** new dialog with full version changelog, live updater controls, and smooth pop-in/out animations.",
      ],
    },
  },
  {
    version: "0.17.8",
    date: "2026-12-30",
    items: {
      de: [
        "CUDA 12.4 sofort sichtbar & synchron an beiden Stellen: neue wiederverwendbare **NVIDIA CUDA 12.4 GPU-Karte** (`src/whisper-cuda-ui.ts`) direkt unter **Erweiterungen & KI → Whisper** **und** unter **Sprache & Video → Mitschriften** — inkl. grünem `GPU aktiv`-Badge, Live-Fortschritt/Abbruch und Sofort-Synchronisation.",
        "Echtes **Hands-Free-Live-Diktat**: Erkennt `„senden“`, `„abschicken“`, `„absenden“` und `„abbrechen“` im Live-Stream nach ~1,2 s Sprechpause automatisch **ohne Klick auf ✓**, zeigt dabei einen animierten Countdown-Balken und bricht ihn sofort ab, sobald du weitersprichst.",
        "Ehrliches Modell-/Backend-Badge & GPU-Animationen: grünes **`Large v3 Turbo · GPU`**-Badge mit CUDA 12.4 (gemessen **146 ms** statt **15,6 s** auf CPU!), warnendes **`Turbo · CPU · CUDA?`**-Badge mit 1-Klick-Sprung zu CUDA, Live-Mikrofonring (`--mic-level`), und **9-s-Countdown-Balken** im Bestätigungsdialog während auf `„Ja“`/`„Nein“` gehört wird.",
        "Auch die Whisper-Modellkarten unter *Erweiterungen & KI* nutzen jetzt die sauberen, ungerahmten, rechtsbündigen `Hugging Face ↗`-Links (0 Overflows, screenshot-geprüft).",
      ],
      en: [
        "CUDA 12.4 front and center in both places: new shared **NVIDIA CUDA 12.4 GPU card** (`src/whisper-cuda-ui.ts`) inside both **Extensions → Whisper** and **Settings → Voice & Video → Transcripts**, synced live with a `GPU active` badge, progress bar, and cancel button.",
        "Hands-free voice commands during live dictation: automatically opens the confirmation dialog after ~1.2 s of silence following `send`/`cancel` (no click needed), with an animated countdown bar that cancels instantly if you keep speaking.",
        "Honest GPU/CPU badges & smooth animations: green **`Large v3 Turbo · GPU`** badge with CUDA 12.4 (measured **146 ms** warm vs. **15.6 s** on CPU!), clickable **`Turbo · CPU · CUDA?`** hint when running Turbo on CPU, audio-reactive mic button ring (`--mic-level`), and a **9 s listening countdown bar** inside the confirmation dialog.",
        "Whisper catalog cards under *Extensions* now use the clean frameless right-aligned `Hugging Face ↗` links (0 overflows, screenshot-audited).",
      ],
    },
  },
  {
    version: "0.17.7",
    date: "2026-12-30",
    items: {
      de: [
        "Mini-LLM-Erweiterungsmenü komplett neu aufgebaut und visuell per Screenshot geprüft: klare Trennung zwischen **Eingebettet (1-Klick, ohne Ollama)** und **Ollama (dein lokaler Server)**, plus neue **Aktive lokale Modelle**-Leiste oben mit direktem Modell-Dropdown und Embedding-Anzeige.",
        "Echte Ollama-Live-Erkennung & 1-Klick-Aktivierung: Nach `ollama pull ...` erkennt KoalaChat das Modell automatisch beim Zurückwechseln (oder per **„Ollama neu scannen“**), markiert es grün als **„In Ollama erkannt“** und lässt dich mit einem Klick darauf umschalten — inklusive sonstiger in Ollama installierter Modelle.",
        "`Qwen3-Embedding 0.6B (Q8_0)` hat jetzt eine eigene Beschreibung und einen direkten **1-Klick-Download-Button** in der Katalog-Karte.",
        "Karten- & Formatierungs-Fixes im gesamten Einstellungs-Dialog: kein Überlaufen von Badges/Texten/Buttons mehr, elegante ungerahmte Quellen-Links (`Hugging Face ↗` / `Ollama Library ↗`) rechtsbündig, sticky Erweiterungsliste links, sauberer Abstand und hervorgehobene Tipp-Box sowie breiteres Glossar-Eingabefeld unter Transkripte.",
      ],
      en: [
        "Redesigned and visually screenshot-audited the Mini-LLM Extensions screen: clear split between **Built-in (1-click, no Ollama)** and **Ollama (your local server)**, plus an **Active local models** bar with an instant model switcher dropdown and active embedding readout.",
        "Live Ollama detection & 1-click switching: after running `ollama pull ...`, KoalaChat detects models automatically on window focus (or via **Rescan Ollama**), highlights them as **Detected in Ollama**, and switches in one click — including extra models installed in Ollama.",
        "`Qwen3-Embedding 0.6B (Q8_0)` now has its own description and a working **1-click download** button right on its catalog card.",
        "Fixed card & layout formatting across Settings: eliminated badge/text/button overflow, turned source links into crisp frameless right-aligned links (`Hugging Face ↗` / `Ollama Library ↗`), made the left extensions column sticky, and polished spacing/widths in Transcript settings.",
      ],
    },
  },
  {
    version: "0.17.6",
    date: "2026-12-30",
    items: {
      de: [
        "Whisper & Live-Diktat komplett repariert: `extensions:transcribe` und `whisper-server:start` nutzen jetzt durchgängig deine echte Modellwahl (`Base`/`Small`/`Large v3 Turbo`), VAD und Glossar statt hart verdrahtetem `ggml-base-q5_1.bin`.",
        "Echtes Live-Streaming-Diktat (`src/dictation-stream.ts` + `src/dictation-ui.ts`): Text erscheint live direkt im Entwurf, kompaktes `#dictation-dock` über `.composer-row` mit 5-Balken-Waveform, Modell-Badge, Wortzähler, Abbruch-/Übernehmen-Buttons, Sprachbefehlen (`„senden“`, `„abschicken“`, `„abbrechen“`) mit Bestätigungsdialog (`„Ja“`/`„Nein“`, Klick oder `Enter`/`Escape`) sowie GPU-Compositor-Animationen.",
        "Audioqualität deutlich verbessert: `conditionSpeechPcm` (75-Hz-High-Pass + RMS-Normalisierung + `tanh`-Limiter), `-sns` (Suppress Non-Speech), `optimalWhisperThreads()` (`~75 %`, max. 12), Sandbox-RAM-Limit auf 2,5 GB & `CpuRate = 90 %`, sowie **31-Tap Hann-sinc Downsampler mit linearer Interpolation** (`+17,4 dB` SNR bei 44,1 kHz, `+10,8 dB` bei 48 kHz).",
        "KI-Streifen (`Vorschläge:` + `Entwurf:` + `Ghost`) standardmäßig aus hinter dem neuen `✦`-Button direkt neben `Aa` (`#composer-ai-toggle`); alle Composer-Leisten und `.composer-extra` animieren jetzt über `interpolate-size: allow-keywords` weich in Höhe und Deckkraft.",
        "Natural-Language- & KI-Emoji-Suche: Kategorie-Aliase, Stoppwörter, Tippfehler-Toleranz (z. B. `„fröhglich“` → `😃`/`😄`) und optionale lokale semantische Suche über unser Embedding-Modell (`src/emoji-search-semantic.ts`).",
        "1-Klick CUDA 12.4 GPU-Beschleunigung für Whisper (optional, isoliert, SHA-256-geprüft, Rev-5-Katalog mit MIT-/NVIDIA-Lizenzhinweis) + automatischer `--flash-attn`-/CPU-Fallback, ehrlicher GPU-Badge, Server-seitiges `--vad` (Silero), Lease-Schutz zwischen Call & Diktat, Fortschrittsbalken/Abbruch beim Modell-Download und `resolveModel()`-Fallback für Archiv-Transkription.",
        "Pre-Release-Audit-Fixes (Mini-LLM, Endpunkte & UI): Embedded Mini-LLM in AI-Workspace, Raum-Dropdown & Call-Chips sichtbar, explizite `Aus`-Option für das Schnellmodell, Cold-Start-Abort-Fix, task-spezifische Qwen3-Embedding-Prompts (`chat`/`settings`/`emoji`), sauberer `pickRecommendedModels`-Filter, verzögertes `.replaceChildren()` für weiche Schließ-Animationen, `#multiselect-bar`-Typo behoben, in-place `.ext-switch`-Patching, `allow-discrete`-Animationen für Panels/Menüs/Details sowie Fokus- & i18n-Fixes.",
      ],
      en: [
        "Fixed Whisper & live dictation end-to-end: `extensions:transcribe` and `whisper-server:start` now consistently honor your selected quality (`Base`/`Small`/`Large v3 Turbo`), VAD, and glossary instead of hardcoding `ggml-base-q5_1.bin`.",
        "Added true live streaming dictation (`src/dictation-stream.ts` + `src/dictation-ui.ts`): text streams live into the draft, slim `#dictation-dock` above `.composer-row` with 5-bar waveform, model badge, word count, cancel/confirm controls, spoken commands (`send`/`cancel`) with confirmation dialog (voice `Yes`/`No`, click, or `Enter`/`Escape`), and compositor-only animations.",
        "Upgraded audio quality: `conditionSpeechPcm` (75 Hz high-pass + RMS normalization + `tanh` limiter), `-sns`, `optimalWhisperThreads()` (`~75%`, max 12), sandbox 2.5 GB RAM / 90% CPU cap, and **31-tap interpolated Hann-sinc downsampler** (`+17.4 dB` SNR at 44.1 kHz, `+10.8 dB` at 48 kHz).",
        "AI helper strip (`Suggestions`, `Rewrite`, `Ghost`) now defaults to OFF behind the new sparkle toggle button next to `Aa` (`#composer-ai-toggle`); all composer bars and `.composer-extra` animate height and opacity smoothly via `interpolate-size: allow-keywords`.",
        "Natural-language & semantic emoji search: category aliases, stopword filtering, typo tolerance (e.g. `fröhglich` → `😃`/`😄`), and optional local embedding ranking (`src/emoji-search-semantic.ts`).",
        "1-click optional CUDA 12.4 GPU acceleration for Whisper (isolated, SHA-256-verified, rev-5 signed catalog with MIT/NVIDIA notice) with automatic `--no-flash-attn` / CPU fallback, honest GPU badge, server-side Silero `--vad`, call/dictation lease protection, model download progress/cancel, and `resolveModel()` fallback for archived audio.",
        "Pre-release audit fixes (Mini-LLM, endpoints & UI): Embedded Mini-LLM visible across AI Workspace, room dropdown, and call chips; explicit `Off` fast-model option; cold-start abort fix; task-specific Qwen3 embedding prompts (`chat`/`settings`/`emoji`); embedding-only discovery guard; delayed `.replaceChildren()` for smooth exit transitions; `#multiselect-bar` typo fix; in-place `.ext-switch` patching; `allow-discrete` panel/menu/disclosure animations; and focus/i18n fixes.",
      ],
    },
  },
  {
    version: "0.17.5",
    date: "2026-12-30",
    items: {
      de: [
        "Vorschlagsleiste (`smart-strip`) über dem Eingabefeld auf eine einzige kompakte Zeile (`flex-wrap: nowrap`) mit seitlichem Scrollen (inkl. Mausrad-Unterstützung) umgestellt.",
        "Vorschlagsleiste lässt sich jetzt über den fixierten `×`-Button rechts auf einen kleinen `▸ Vorschläge`-Toggle einklappen; der Zustand wird in `localStorage` dauerhaft gespeichert.",
      ],
      en: [
        "Changed the suggestion strip (`smart-strip`) above the composer to a single compact horizontal-scrolling row (`flex-wrap: nowrap`) with mouse-wheel horizontal scrolling.",
        "Added a pinned `×` button to collapse suggestions into a compact `▸ Suggestions` toggle; collapsed state persists across rooms and restarts in `localStorage`.",
      ],
    },
  },
  {
    version: "0.17.4",
    date: "2026-12-30",
    items: {
      de: [
        "Erweiterungsupdate dauerhaft behoben: Signiertes `extensions/extension-catalog.json` als Revision 4 neu signiert (enthält jetzt `miniLlm.embeddingModel` passend zu `extensions/catalog.json`), kanonischer JSON-Vergleich in `validateCatalogUpgrade()` sowie konsistente Cache-Validierung beim Start.",
        "Eingebettetes Mini-LLM schaltet sich nicht mehr von selbst aus: Persistenter `enabled`-Schalter im Tresor (`extensions:mini-llm-enable`), Live-Statusereignisse (`extensions:mini-llm-status-changed`), `stopChat()` hält den Embedding-Server am Leben, CPU-Argumente ohne `-ctk`/`-ctv`, sauberes Embedding-Startverhalten, `desktop.ini`-Toleranz und klare Fehlertexte.",
        "Erweiterungs- & Download-Härtung: Atomarer Verzeichnistausch mit Backup-Rollback, HTTP-416-/EOF-Recovery, Symlink-Prüfung, sauberes `uninstall()` mit Busy-Guards, `whisper.verified()` vor `whisper-server:start` sowie echte Fehlertexte bei Updates und Transkription.",
        "Netzwerk, Proxy & Updater gehärtet: `socks4a://`, `socks5h://`, `user:pass@` und `:token@`-Proxies erhalten, SOCKS5-IP-Literale (`ATYP 0x01/0x04`), `socket.pause()` vor `unshift()`, Happy-Eyeballs-DNS-Fallback (`resolvePublicAll`), LAN-LLM-Endpoints, Proxy-Routing in RTC/`.well-known`, manuelle Redirect-Validierung in GIF-Proxy/OAuth/Profile/Map-Tiles, Giphy-Parameter und `KoalaChat-Update-<version>-<ts>.exe` mit Fehlerdialog.",
        "Erweiterungs-UI & Native-Setup: `applyActiveAssetPackTokens()` räumt alle gesetzten `--koala-*`-Variablen sauber ab, `macWhisper`/`macMiniLlm`-Katalogupdates, korrekter Plattformtext, echter Tab-Zähler für eigene Pakete und Retry-Backoff bei `Directory.Move` im Windows-Setup.",
      ],
      en: [
        "Permanently fixed extension catalog updates: re-signed `extensions/extension-catalog.json` as revision 4 (now matching `extensions/catalog.json` including `miniLlm.embeddingModel`), canonical JSON comparison in `validateCatalogUpgrade()`, and startup cache consistency checks.",
        "Embedded Mini-LLM no longer flips back to OFF automatically: persistent vault-backed `enabled` preference (`extensions:mini-llm-enable`), live status events (`extensions:mini-llm-status-changed`), `stopChat()` preserves the embedding server, safe CPU flags without `-ctk`/`-ctv`, clean embedding args, `desktop.ini` tolerance, and visible startup errors.",
        "Hardened extension installs & downloads: atomic backup-and-swap installs, HTTP 416 / premature EOF recovery, symlink guards, busy-guarded `uninstall()`, `whisper.verified()` before `whisper-server:start`, and real error details for updates and transcription.",
        "Hardened networking, proxies & updater: preserves `socks4a://`, `socks5h://`, `user:pass@`, and `:token@` proxies, SOCKS5 IP literal address types (`0x01`/`0x04`), `socket.pause()` before `unshift()`, Happy Eyeballs DNS fallback (`resolvePublicAll`), LAN LLM endpoints, proxy-routed RTC/`.well-known`, manual redirect validation across GIF proxy/OAuth/profile/map tiles, Giphy query parameters, and unique Windows updater helper filename with error dialog.",
        "Extension UI & native setup polish: tracked `--koala-*` token cleanup in `applyActiveAssetPackTokens()`, `macWhisper`/`macMiniLlm` live catalog updates, accurate platform labels, real Own-tab pack count, and retry backoff for `Directory.Move` in the Windows setup helper.",
      ],
    },
  },
  {
    version: "0.17.3",
    date: "2026-12-30",
    items: {
      de: [
        "Erweiterungskatalog-Update behoben: `maxCatalogLifetimeMs` in `desktop/extension-catalog.cts` war auf 180 Tage begrenzt und wies den offiziellen signierten Katalog (Ablauf `2027-06-30`, ~181,5 Tage) fälschlich ab. Grenze auf 366 Tage angehoben.",
        "Neuer Regressionstest prüft `verifyCatalog()` gegen das echte signierte `extensions/extension-catalog.json` des Repositories.",
      ],
      en: [
        "Fixed extension catalog updates: `maxCatalogLifetimeMs` in `desktop/extension-catalog.cts` was set to 180 days, falsely rejecting the official signed catalog (expires `2027-06-30`, ~181.5 days). Raised limit to 366 days.",
        "Added regression test validating `verifyCatalog()` against the repository's real signed `extensions/extension-catalog.json`.",
      ],
    },
  },
  {
    version: "0.17.2",
    date: "2026-12-30",
    items: {
      de: [
        "Kritischer Auto-Updater-Fix: In `desktop/app-update.cts` wurde `init?.redirect` nicht an `httpFetch` weitergereicht, sodass GitHubs `302`-Redirect beim Abruf von `latest-manifest.json` und ZIP-Archiv mit `Redirect refused` abbrach (betroffen waren `0.17.0` und `0.17.1`).",
        "Dauerhafte Regressionstests in `test/updater-redirect.spec.ts` prüfen `httpFetch` mit `redirect: \"manual\"` gegen einen echten lokalen HTTP-Server, den Weiterreichungs-Vertrag in `app-update.cts` sowie den vollständigen `302`-Ablauf für Manifest-Prüfung und Archiv-Download inkl. Ed25519- & SHA-512-Prüfung.",
      ],
      en: [
        "Critical auto-updater fix: `desktop/app-update.cts` dropped `init?.redirect` when calling `httpFetch`, causing GitHub's `302` redirects for `latest-manifest.json` and the release archive to fail with `Redirect refused` (affecting `0.17.0` and `0.17.1`).",
        "Added permanent regression tests in `test/updater-redirect.spec.ts` covering `httpFetch` with `redirect: \"manual\"` against a real local HTTP server, the forwarding contract in `app-update.cts`, and full `302` manifest check + archive download with Ed25519 & SHA-512 verification.",
      ],
    },
  },
  {
    version: "0.17.1",
    date: "2026-12-30",
    items: {
      de: [
        "Whisper Live-Streaming (#99) stabilisiert: Pipe-Deadlock (`stderr`) in `whisper-server.cts` behoben, RMS-Energie-/Silence-Gate + Single-Flight-Queue gegen Decode-Stürme, Noise-/Halluzinationsfilter, geschützter `finalize()`/`abort()`-Lebenszyklus ohne Geister-Zeilen, Circuit-Breaker mit Fallback auf `whisper-cli` sowie sauberes Beenden bei Lock, Logout und Deinstallation.",
        "Mini-LLM & 1-Klick-Setup (#65) repariert: `embeddedMiniLlm` aktiviert KI-Panel & Raumzusammenfassung automatisch ohne externes Profil; Embedding-Server erhält `error`-Listener, RAM-Guard, Generation-Guard und eigenen Idle-Unload-Timer; Windows-CPU-only-Runtime löst keinen GPU-Fehlstart mehr aus; deterministische Staging-Ordner für echtes Download-Resume; `--jinja` & `-fa on`.",
        "Sicherheit, Proxy (#84) & Privatsphäre: `Uint8Array`-Uploads laufen über `guardedFetch` (SSRF/DNS-Rebinding-Schutz), Proxy-Routing in Media-Downloads, Login/Register, OAuth und `extension-download.cts` geschlossen, `socks4://`/`socks4a://` abgewiesen, Magic-Byte-EXIF-Prüfung in `stripImageMetadata()`, Katalog-Ablauf- & Symlink-Prüfung, atomare Schreibpfade mit `flush: true` und `atomicRenameWithRetry`, sowie Ignorier-/E2EE-Filter in Follow-up-Radar, Suche und Smart-Compose.",
        "Performance, Fokus, Barrierefreiheit & i18n: `highlight.js` als lazy `hljs-vendor`-Chunk ausgelagert (`markdown-vendor`: 294,5 KB → 134,5 KB), `O(n)`-Follow-up-Radar, `WeakSet`-Snapshot-Cache im `SemanticIndex`, GIF-Blob-URL-Cleanup, inkrementeller `VirtualTimeline`-Append, `O(1)`-AudioWorklet-Limiter, Compositor-only-Animationen inkl. Overlay-Reduced-Motion, priorisierte `Escape`-Kaskade, `ocr-region`-Fokus-Trap, Screenreader-Ruhe und vollständige DE/EN-Übersetzung (`auditUi`).",
      ],
      en: [
        "Whisper live streaming (#99) hardened: fixed `stderr` pipe deadlock in `whisper-server.cts`, added RMS silence gate + single-flight serialization queue to prevent decode storms, hallucination/noise filtering, guarded `finalize()`/`abort()` lifecycle preventing ghost tentative rows, circuit breaker falling back cleanly to `whisper-cli`, and clean shutdown on lock, logout, and uninstall.",
        "Mini-LLM & 1-click setup (#65) fixed: `embeddedMiniLlm` now automatically enables AI panel & room summary without an external profile; embedding server gained `error` listener, RAM guard, generation guard, and idle-unload timer; Windows CPU-only bundles no longer attempt GPU offload; deterministic staging directories enable real download resume; added `--jinja` and `-fa on`.",
        "Security, proxy (#84) & privacy: `Uint8Array` uploads now route through `guardedFetch` (SSRF/DNS-rebinding protection), closed proxy bypasses in media downloads, login/register, OAuth, and `extension-download.cts`, rejected `socks4://`/`socks4a://`, added magic-byte EXIF detection in `stripImageMetadata()`, catalog expiry & symlink checks, atomic writes with `flush: true` and `atomicRenameWithRetry`, and ignored-user/E2EE filters in Follow-up Radar, search, and smart compose.",
        "Performance, focus, accessibility & i18n: lazy-loaded `highlight.js` into `hljs-vendor` (`markdown-vendor`: 294.5 KB → 134.5 KB), `O(n)` Follow-up Radar, `WeakSet` snapshot cache in `SemanticIndex`, GIF blob URL cleanup, incremental `VirtualTimeline` tail append, `O(1)` AudioWorklet limiter, compositor-only animations with overlay reduced-motion support, prioritized `Escape` cascade, `ocr-region` focus trap, calmer `aria-live` regions, and complete DE/EN translations (`auditUi`).",
      ],
    },
  },
  {
    version: "0.17.0",
    date: "2026-12-30",
    items: {
      de: [
        "Stats for Nerds (F-52) komplett neu gestaltet: Ampel-Farbcodierung (`gut`/`mittel`/`schlecht`), Richtungs- und Trend-Pfeile (`↓`/`↑`, `↗`/`↘`/`→`), KPI-Karten inkl. geschätzter Sprachqualität (MOS), visuelle Route-Pipeline (`Lokal ⇄ P2P/TURN ⇄ Gegenüber`), 2×2-SVG-Verlaufsdiagramme mit Gradient-Fill (Ping, Verlust, Dual-Series-Durchsatz, Jitter) sowie Audio-Pegelbalken.",
        "Main-Prozess-Proxy (`#84`) & Desktop-GIF-Suche (`#83`): neuer zentraler `http-client.cts` mit HTTP-CONNECT/HTTPS/SOCKS5-Tunneling (Remote-DNS ohne DNS-Leak, Fail-Closed) für OAuth, RTC, Kartenkacheln, Erweiterungskatalog und Updater; GIF-Suche & Download laufen sicher über Main-IPC mit TTL-URL-Allowlist, Magic-Byte-Check und Blob-Previews (CSP bleibt geschlossen).",
        "Rapid-Send Neustart-Persistierung (`#94`): `PendingSendStore` sichert wartende Schnellsendungen verschlüsselt im Profil-Vault und stellt sie nach Reload/Crash mit identischer `txnId` idempotent wieder her.",
        "OCR-Bereichsauswahl & Markdown (`#86`): interaktives Snipping-Crop-Modal (HiDPI, Enter/Esc, Ganzes-Bild-Option) sowie Umschalter zwischen formatierter Markdown-Vorschau (Überschriften, Listen, Key-Value, Tabellen, sicher mit DOMPurify) und Roh-Text.",
        "Erweiterungen v2 (`#98`), Sprach-Grundbausteine (`#99`, `#100`, `#101`) & Release-Engineering (`#95`, `#97`): `SEC-24`-Origin-Härtung, dynamischer Katalog-Snapshot-IPC, `ExtensionHost` mit `apiVersion`/`AbortSignal`/`onDispose`, `settings-search-semantic`-Adapter, gemeinsamer Rohspur-Mikrofon-Manager, LocalAgreement-2-Whisper-Kern + persistenter `whisper-server`-Controller, Muted-Speaking-Detektor + Sound, Call-Away-Klassifikator + GBNF-Grammatik sowie abwärtskompatible Update-Manifest-v2-Prüfung (`platform`/`arch`/`commit`) und automatischer Stable-Channel ab `1.0.0`.",
      ],
      en: [
        "Stats for Nerds (F-52) redesigned: color-coded quality thresholds, directional and trend arrows (`↓`/`↑`, `↗`/`↘`/`→`), KPI cards with estimated voice quality (MOS), visual route pipeline (`Local ⇄ P2P/TURN ⇄ Remote`), 2×2 shaded SVG area sparklines (ping, loss, dual-series throughput, jitter) and live audio level bars.",
        "Main-process proxy (`#84`) & desktop GIF search (`#83`): centralized `http-client.cts` with HTTP-CONNECT/HTTPS/SOCKS5 tunneling (remote DNS without leaks, fail-closed) wired into OAuth, RTC, map tiles, extension catalog and updater; GIF search & download run safely through Main IPC with TTL URL allowlist, magic-byte validation and blob previews while keeping CSP closed.",
        "Rapid-send restart persistence (`#94`): `PendingSendStore` saves queued sends encrypted in the profile vault and recovers them after reload/crash using the same `txnId` for idempotency.",
        "OCR region selection & Markdown (`#86`): interactive snipping-style crop modal (HiDPI, Enter/Esc, full-image option) plus formatted Markdown preview (headings, lists, key-value, tables, sanitized via DOMPurify) with raw text toggle.",
        "Extensions v2 (`#98`), voice core modules (`#99`, `#100`, `#101`) & release engineering (`#95`, `#97`): `SEC-24` origin allowlist hardening, dynamic catalog snapshot IPC, `ExtensionHost` `apiVersion`/`AbortSignal`/`onDispose`, cached settings semantic search adapter, shared raw mic capture manager, LocalAgreement-2 Whisper streaming core + persistent `whisper-server` controller, muted-speaking detector + tone, call-away classifier + GBNF grammar, backward-compatible update manifest v2 (`platform`/`arch`/`commit`), and automatic stable channel starting at `1.0.0`.",
      ],
    },
  },
  {
    version: "0.15.2",
    date: "2026-12-29",
    items: {
      de: [
        "Anruf-Aufnahme: Start-/Stop-Meldungen erscheinen nicht mehr als Chat-Nachrichten, sondern nur noch als Hinweis im Anruf (genau wie bei der Mitschrift).",
        "Anruf-Ansicht: doppeltes übereinanderliegendes Koala-Maskottchen bei aktiviertem Koala-Avatar im 1:1-Anruf behoben.",
        "Aufnahme-Mixer neu aufgebaut: nutzt jetzt dieselben `AudioWorklet`-Taps pro Spur (`call-transcript-tap.js`) wie die Live-Mitschrift, sodass eigene Stimme und Gegenüber zuverlässig und synchron auf der gemeinsamen 16-kHz-Clock aufgenommen werden.",
        "Noisegate & Audio-Härtung: Sperrdämpfung auf -60 dB vertieft, `outputs[0]`-Guard und `sampleRate`-Fallback mit Warnlog ergänzt, `callInputGain` beim Mikrofontest übergeben, sowie Track-Fehler-Absicherung in `call-amplifier.ts` und AudioContext-Cleanup in `voice-recorder.ts`.",
        "Abhängigkeiten & CI aktualisiert (`vite` 8.4.6, `synapse` v1.167.1, `livekit-server` v1.14.1, `MAS` 1.31.1, `actions/checkout` 7.0.1, `actions/setup-node` 7.2.0).",
      ],
      en: [
        "Call recording notices: start/stop notices are now hidden from the chat timeline and shown strictly as an in-call badge (matching live transcription).",
        "Call view: fixed duplicate stacked koala mascots when the peer uses the koala avatar in a 1:1 call.",
        "Call recording mixer rebuilt: now uses per-track `AudioWorklet` taps (`call-transcript-tap.js`) matching live transcription so both your own microphone and remote voices mix reliably on a shared 16 kHz clock.",
        "Noise gate & audio hardening: deepened floor attenuation to -60 dB, added empty-output guard and `sampleRate` fallback with warning log, passed `callInputGain` in the mic test, guarded `createMediaStreamSource` in `call-amplifier.ts`, and closed leaked `AudioContext` on setup errors in `voice-recorder.ts`.",
        "Dependencies & CI updated (`vite` 8.4.6, `synapse` v1.167.1, `livekit-server` v1.14.1, `MAS` 1.31.1, `actions/checkout` 7.0.1, `actions/setup-node` 7.2.0).",
      ],
    },
  },
  {
    version: "0.15.1",
    date: "2026-12-29",
    items: {
      de: [
        "Gespeicherte Mitschriften: „Öffnen“ öffnet direkt in einer Markdown-Modal-Ansicht (mit Rohtext-Umschalter, Kopieren, sicherem Link-Check und „Extern öffnen“); Aktionen in einem kompakten ⋯-Menü aufgeräumt.",
        "Aufbewahrtes Anruf-Audio: direkt abschnittweise anhörbar (Sprecherfilter, Vor/Zurück, automatisches Weiterspielen) und als kombinierte WAV-Datei speicherbar.",
        "Erweiterungen & KI: abgeschnittene Detailspalte durch CSS-Spezifitätsfix behoben; Download-Härtung (Content-Range-Prüfung, Retry ab Byte 0, kein Abort-Listener-Leak), Mac-Fallback-Fix und kleinere Windows-Env-Allowlist für Mini-LLM.",
        "Sicherheit & Datenverlust-Fixes: Schlüsselverlust-Warnung für alle Konten beim Abmelden, Bestätigungen für Deep-Link-Beitritt, Zweitkonto-Trennen, Identitätswechsel, Ignorieren und PIN-Entfernung; fail-closed EXIF-/APP2-Stripping, ablaufende/ignorierte Nachrichten aus Suche & Semantik ausgeschlossen.",
        "Stabilität, Performance & Paketgröße: ein gemeinsames Toast-Fenster mit automatischer Leerlauf-Freigabe (spart bis zu zwei Renderer-Prozesse), Node-V8-Compile-Cache im Main-Prozess, gestreamte & gecachte App-Assets (`protocol.handle`), verlustfreie WebP-Koala-Sprites, `content-visibility` und GPU-Switch in den Erweiterungen, 64-MiB-Budget für die Bildeditor-Undo-Historie, effizienteres Wort-Pruning in der Raumstatistik, pausierter Pet-Idle-Timer bei gesperrtem/verstecktem Fenster, Overlay-Lock-Screen-Guard, Legacy-SSO-CSRF-Nonce, Post-Await-Guards in IPC-Handlern, Transkript-Race/Sekunden-Korrektur, Stummschaltungs-Fix (`notifyMode`), GIF-Verlauf-UUIDs, Wellenform ohne CSP-Fehler, Update-SHA-512-Prüfung vor Helper-Start und ~64 MiB kleineres Desktop-Paket ohne ungenutzte `node_modules`.",
      ],
      en: [
        "Saved transcripts: “Open” now opens directly in an in-app Markdown modal (raw toggle, copy, safe link checks, and “Open externally”); secondary actions tucked into a compact ⋯ menu.",
        "Kept call audio: play back archived sections directly (speaker filter, prev/next, auto-advance) and export as a combined WAV file.",
        "Extensions & AI: fixed cramped detail pane caused by a CSS specificity bug; hardened downloads (Content-Range check, clean retry from byte 0, no abort listener leak), macOS fallback fix, and minimal Windows env allowlist for mini-LLM.",
        "Security & data-loss fixes: key-loss warnings across all accounts on sign-out, confirmations for deep-link joins, disconnecting secondary accounts, identity changes, ignoring users, and PIN removal; fail-closed EXIF/APP2 stripping; expiring and ignored messages excluded from search and semantic index.",
        "Stability, performance & package size: single reused toast window with idle teardown (saves up to two renderer processes), Node V8 compile cache in the main process, streamed & cached app assets (`protocol.handle`), lossless WebP koala sprites, `content-visibility` and GPU-composited toggle in extensions, 64 MiB byte cap on image-editor undo history, deferred word-map pruning in room stats, paused pet idle timer while hidden/locked, overlay lock-screen guard, legacy SSO CSRF nonce, post-await IPC guards, transcript reopen race & millisecond line-edit fix, mute precedence fix (`notifyMode`), valid UUIDs for recent GIFs, CSP-safe voice waveforms, pre-helper SHA-512 re-verify on updates, and ~64 MiB smaller desktop bundle without unused `node_modules`.",
      ],
    },
  },
  {
    version: "0.15.0",
    date: "2026-12-29",
    items: {
      de: [
        "Pre-1.0-Audit behoben: alle P0/P1-Befunde (Portable-Schutz, Tresor-Löschung, Link-Sicherheit, Sende-Queue, Einstellungs-Sync, Logout, CI-Gate).",
        "KI-Assistent (Mini-LLM), Modell-Katalog, natürliche Suche, 10 Klingeltöne & Auflege-/Besetzt-Ton, lokale Anrufaufnahme, Live-Mitschrift mit Wortkorrektur.",
        "Feature-Roadmap Phasen 1–5: Link-Sicherheitswarnung, EXIF-Stripping, Anti-Screenshot, Benachrichtigungsvorschau, Raum-Wallpaper, Spellcheck-Sprachen, Force-TURN u. a.",
        "Erweiterungen: Audit A–C (Resume-Downloads, Katalog-Schema v2, Community-Asset-Packs); Markdown-Reader für .txt/.md-Anhänge; 2-Schritt-Senden bei zu großen Nachrichten.",
      ],
      en: [
        "Pre-1.0 audit fixed: every P0/P1 finding (portable install protection, vault removal, link safety, send queue, settings sync, logout, CI gate).",
        "AI assistant (mini LLM), model catalog, natural search, 10 ringtones & hangup/busy tone, local call recording, live transcript word correction.",
        "Feature roadmap phases 1–5: link safety warnings, EXIF stripping, anti-screenshot, notification preview, room wallpapers, spellcheck languages, force TURN, and more.",
        "Extensions: audit A–C (resumable downloads, catalog schema v2, community asset packs); Markdown reader for .txt/.md attachments; two-step send for oversized messages.",
      ],
    },
  },
  {
    version: "0.14.2",
    date: "2026-12-28",
    items: {
      de: [
        "Design-Pakete & Farbpaletten komplett kompakt als Swatch-Chips — kein Überlauf bei langen Namen wie Deuteranopie/Protanopie mehr.",
        "Vorgaben je Raum als kompakte einzeilige Akkordeon-Zeilen mit Suchfeld (statt riesiger Karten).",
        "Töne je Ereignis & Anruf-Server standardmäßig sauber eingeklappt (-1.120 px Scrollhöhe in Benachrichtigungen).",
        "Modernes Motion Studio: Presets + Tempo oben, interaktive klickbare Live-Vorschau darüber, 2-Spalten-Matrix mit ▶-Buttons.",
      ],
      en: [
        "Compact swatch chips for design packs & palettes — no more overflow on long names like Deuteranopia/Protanopia.",
        "Per-room overrides rebuilt as compact single-line accordions with live search filter.",
        "Per-event sounds & call server collapsed by default (-1,120 px shorter notifications page).",
        "Modern Motion Studio: presets + speed inline, clickable live stage above, compact 2-column matrix with ▶ play buttons.",
      ],
    },
  },
  {
    version: "0.14.1",
    date: "2026-12-28",
    items: {
      de: [
        "Effekt-Vorschau repariert: lesbare Comboboxen, Dark-Mode-Kontrast, funktionierende Löschen-Animation & Mini-Vorschauen (F-60).",
        "Neue Tipp-Indikatoren neben Punkten: Equalizer-Balken, Lauflicht, Schreib-Cursor & Ring (F-61).",
        "Einstellungen entcluttert: neue Gruppe „Daten & Profile“, einklappbare Bereiche, Versions-/Open-Source-Link & Changelog-Dialog (F-54, F-59).",
        "Bot-/Feed-Räume, zweiachsige Raumregeln (Stiller Unread, Auto-Gelesen) & Keyword-Filter mit Live-Vorschau (F-56–F-58).",
        "Smarte Settings-Suche, minimalistischere Medienansicht & optionale private GIF-Suche (F-53, F-55, F-48).",
      ],
      en: [
        "Fixed effects preview: readable comboboxes, dark-mode contrast, working delete preview & mini previews (F-60).",
        "Diversified typing indicators beyond dots: equalizer bars, shimmer bar, cursor & ring (F-61).",
        "Decluttered settings: new “Data & Profiles” group, collapsible sections, version/open-source link & changelog dialog (F-54, F-59).",
        "Bot/feed rooms, simplified room rules (silent unread, auto-read) & keyword filters with live preview (F-56–F-58).",
        "Smart settings search, minimalist media lightbox & optional private GIF search (F-53, F-55, F-48).",
      ],
    },
  },
  {
    version: "0.14.0",
    date: "2026-12-28",
    items: {
      de: [
        "19 Farbpaletten, 10 Design-Packs, Akzent-Verläufe & Avatar-Formen.",
        "10 anpassbare Animations-Kategorien, eigene Hintergründe/Sounds/CSS & In-Game Voice Overlay.",
      ],
      en: [
        "19 palettes, 10 design packs, accent gradients & avatar shapes.",
        "10 customizable animation categories, custom wallpapers/sounds/CSS & in-game voice overlay.",
      ],
    },
  },
  {
    version: "0.13.9",
    date: "2026-12-27",
    items: {
      de: [
        "Datei-Uploads folgen dem Matrix-Server-Limit (`m.upload.size`, bis 256 MiB).",
        "Anhang-Warnleiste im Composer ist wegklickbar und blendet automatisch aus.",
      ],
      en: [
        "File uploads follow the Matrix server limit (`m.upload.size`, up to 256 MiB).",
        "Attachment warning bar in the composer is dismissible and auto-hides.",
      ],
    },
  },
];

export function appVersion(): string {
  return typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.14.0";
}

function parseSemverParts(version: string): [number, number, number] | undefined {
  const m = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/u.exec(version.trim());
  if (!m) return undefined;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isNewerVersion(current: string, previous: string): boolean {
  const a = parseSemverParts(current);
  const b = parseSemverParts(previous);
  if (!a || !b) return current !== previous;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/**
 * Decides whether to show the "What's new" popup:
 * - "silent-init": first install (no lastSeenVersion yet) → store silently, do not pop up.
 * - "show": updated from an older version → show once and store current version.
 * - "none": already seen or downgraded.
 */
export function changelogStartupAction(current: string, lastSeen?: string): "silent-init" | "show" | "none" {
  const cleanCurrent = current.trim();
  const cleanLast = (lastSeen ?? "").trim();
  if (!cleanCurrent) return "none";
  if (!cleanLast) return "silent-init";
  if (cleanLast === cleanCurrent) return "none";
  return isNewerVersion(cleanCurrent, cleanLast) ? "show" : "none";
}

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string; children?: InlineToken[] }
  | { kind: "em"; text: string; children?: InlineToken[] }
  | { kind: "code"; text: string };

/** Safely tokenizes simple inline markdown (`**bold**`, `*italic*`, `` `code` ``, including nested code/em) without HTML parsing. */
export function parseInlineMarkdown(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /(\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: "text", text: input.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      const inner = match[2];
      tokens.push(inner.includes("`") || inner.includes("*")
        ? { kind: "strong", text: inner, children: parseInlineMarkdown(inner) }
        : { kind: "strong", text: inner });
    } else if (match[3] !== undefined) {
      tokens.push({ kind: "code", text: match[3] });
    } else if (match[4] !== undefined) {
      const inner = match[4];
      tokens.push(inner.includes("`")
        ? { kind: "em", text: inner, children: parseInlineMarkdown(inner) }
        : { kind: "em", text: inner });
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < input.length) {
    tokens.push({ kind: "text", text: input.slice(lastIndex) });
  }
  return tokens;
}

function appendInlineMarkdown(parent: HTMLElement, text: string) {
  const appendTokens = (target: HTMLElement, tokens: InlineToken[]) => {
    for (const token of tokens) {
      if (token.kind === "text") {
        target.append(document.createTextNode(token.text));
        continue;
      }
      const el = document.createElement(token.kind);
      if (token.kind !== "code" && token.children) appendTokens(el, token.children);
      else el.textContent = token.text;
      target.append(el);
    }
  };
  appendTokens(parent, parseInlineMarkdown(text));
}

function renderEntryList(entry: ChangelogEntry, lang: "de" | "en"): HTMLUListElement {
  const ul = document.createElement("ul");
  ul.className = "changelog-list";
  for (const text of entry.items[lang]) {
    const li = document.createElement("li");
    appendInlineMarkdown(li, text);
    ul.append(li);
  }
  return ul;
}

function makeSvg(pathData: string, viewBox = "0 0 24 24"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function prefersReducedMotion(): boolean {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return true;
  return document.documentElement.dataset.motionScale === "0";
}

type DialogMode = "about" | "whatsnew";

const activeCleanups = new WeakMap<HTMLDialogElement, () => void>();
const closingDialogs = new WeakSet<HTMLDialogElement>();

function closeDialogAnimated(dialog: HTMLDialogElement) {
  if (!dialog.open || closingDialogs.has(dialog)) return;
  if (prefersReducedMotion()) {
    dialog.close();
    return;
  }
  closingDialogs.add(dialog);
  dialog.dataset.closing = "true";
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    dialog.removeEventListener("animationend", onEnd);
    delete dialog.dataset.closing;
    closingDialogs.delete(dialog);
    if (dialog.open) dialog.close();
  };
  const onEnd = (event: AnimationEvent) => {
    if (event.target === dialog) finish();
  };
  dialog.addEventListener("animationend", onEnd);
  window.setTimeout(finish, 260);
}

export function openAboutDialog(
  platform: Pick<Platform, "openLink">,
  onDismiss?: () => void,
  options?: { mode?: DialogMode; focusSection?: "changelog" | "about" },
) {
  const mode: DialogMode = options?.mode ?? "about";
  let dialog = document.getElementById("changelog-dialog") as HTMLDialogElement | null;
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "changelog-dialog";
    dialog.className = "changelog-dialog about-dialog";
    dialog.setAttribute("aria-labelledby", "about-title");
    document.body.append(dialog);
  } else {
    dialog.className = "changelog-dialog about-dialog";
    dialog.setAttribute("aria-labelledby", "about-title");
  }
  activeCleanups.get(dialog)?.();
  delete dialog.dataset.closing;
  closingDialogs.delete(dialog);

  const lang: "de" | "en" = getLocale().startsWith("en") ? "en" : "de";
  const current = appVersion();
  const [latest, ...older] = changelogEntries;

  // --- Hero header ---
  const head = document.createElement("header");
  head.className = "about-hero";

  const iconWrap = document.createElement("div");
  iconWrap.className = "about-icon-wrap";
  const img = document.createElement("img");
  img.src = "/brand/icon.png";
  img.alt = "";
  img.width = 48;
  img.height = 48;
  img.className = "about-icon";
  iconWrap.append(img);

  const identity = document.createElement("div");
  identity.className = "about-identity";
  const h2 = document.createElement("h2");
  h2.id = "about-title";
  h2.textContent = mode === "whatsnew" ? t("changelog.title", { version: current }) : "KoalaChat";

  const metaRow = document.createElement("div");
  metaRow.className = "about-meta-row";

  const versionBtn = document.createElement("button");
  versionBtn.type = "button";
  versionBtn.className = "about-version-pill";
  versionBtn.title = t("about.copyVersion");
  versionBtn.setAttribute("aria-label", `${t("about.copyVersion")}: v${current}`);
  const versionText = document.createElement("span");
  versionText.textContent = `v${current}`;
  const versionIcon = makeSvg("M9 9h10v10H9zM5 15V5h10");
  versionBtn.append(versionText, versionIcon);
  let copyTimer: number | undefined;
  versionBtn.onclick = () => {
    void navigator.clipboard?.writeText(current).catch(() => {});
    versionBtn.dataset.copied = "true";
    versionText.textContent = t("about.copied");
    versionIcon.replaceWith(makeSvg("m5 12.5 4.5 4.5L19 7.5"));
    if (copyTimer !== undefined) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      delete versionBtn.dataset.copied;
      versionText.textContent = `v${current}`;
      const currentSvg = versionBtn.querySelector("svg");
      currentSvg?.replaceWith(makeSvg("M9 9h10v10H9zM5 15V5h10"));
      copyTimer = undefined;
    }, 1500);
  };

  const licenseBadge = document.createElement("span");
  licenseBadge.className = "about-license-badge";
  licenseBadge.textContent = "Apache-2.0";

  metaRow.append(versionBtn, licenseBadge);
  identity.append(h2, metaRow);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-button about-close";
  closeBtn.setAttribute("aria-label", t("common.close"));
  closeBtn.title = t("common.close");
  closeBtn.append(makeSvg("M6 6l12 12M18 6 6 18"));
  closeBtn.onclick = () => closeDialogAnimated(dialog!);

  head.append(iconWrap, identity, closeBtn);

  // --- Body ---
  const body = document.createElement("div");
  body.className = "about-body";

  // Live Update card
  const updateCard = document.createElement("section");
  updateCard.className = "about-update-card";
  updateCard.setAttribute("aria-label", t("about.updatesTitle"));

  const updateTop = document.createElement("div");
  updateTop.className = "about-update-top";

  const statusIndicator = document.createElement("span");
  statusIndicator.className = "about-update-indicator";
  statusIndicator.setAttribute("aria-hidden", "true");

  const statusTextWrap = document.createElement("div");
  statusTextWrap.className = "about-update-copy";
  const statusText = document.createElement("p");
  statusText.className = "about-update-status";
  statusText.setAttribute("role", "status");
  statusText.setAttribute("aria-live", "polite");
  const manualHint = document.createElement("p");
  manualHint.className = "about-update-hint";
  manualHint.textContent = t("update.manualHint");
  manualHint.hidden = true;
  statusTextWrap.append(statusText, manualHint);

  updateTop.append(statusIndicator, statusTextWrap);

  const progressWrap = document.createElement("div");
  progressWrap.className = "about-progress";
  progressWrap.hidden = true;
  const progressBar = document.createElement("div");
  progressBar.className = "about-progress-bar";
  progressWrap.append(progressBar);

  const updateActions = document.createElement("div");
  updateActions.className = "about-update-actions";

  const checkBtn = document.createElement("button");
  checkBtn.type = "button";
  checkBtn.className = "about-check-btn";
  const refreshIcon = makeSvg("M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6");
  const checkLabel = document.createElement("span");
  checkLabel.textContent = t("update.check");
  checkBtn.append(refreshIcon, checkLabel);
  checkBtn.onclick = () => {
    void checkForUpdateNow();
  };

  const applyBtn = document.createElement("button");
  applyBtn.type = "button";
  applyBtn.className = "primary about-apply-btn";
  applyBtn.hidden = true;
  applyBtn.onclick = () => {
    void installUpdateNow();
  };

  updateActions.append(checkBtn, applyBtn);
  updateCard.append(updateTop, progressWrap, updateActions);

  const renderUpdate = (next: UpdateState | undefined) => {
    if (!next || next.phase === "unsupported") {
      updateCard.dataset.phase = "unsupported";
      statusText.textContent = t("about.unsupported");
      manualHint.hidden = true;
      progressWrap.hidden = true;
      checkBtn.hidden = true;
      applyBtn.hidden = true;
      return;
    }
    updateCard.dataset.phase = next.phase;
    checkBtn.hidden = false;
    statusText.textContent = describeUpdateState(next);
    manualHint.hidden = next.canInstall;
    const isDownloading = next.phase === "downloading";
    const isChecking = next.phase === "checking";
    checkBtn.disabled = isChecking || isDownloading;
    checkBtn.dataset.spinning = isChecking ? "true" : "false";
    progressWrap.hidden = !isDownloading;
    if (isDownloading) {
      const pct = Math.max(0, Math.min(100, Math.round(next.percent ?? 0)));
      progressBar.style.width = `${pct}%`;
    }
    const label = updateActionLabel(next);
    applyBtn.hidden = !label;
    applyBtn.textContent = label;
    applyBtn.disabled = isDownloading;
  };

  renderUpdate(getUpdateState());
  const stopUpdates = watchUpdates(renderUpdate);

  // Changelog section
  const changelogSection = document.createElement("section");
  changelogSection.className = "about-changelog";
  changelogSection.setAttribute("aria-label", t("about.whatsNew"));

  const changelogHead = document.createElement("div");
  changelogHead.className = "about-changelog-head";
  const changelogTitle = document.createElement("h3");
  changelogTitle.textContent = t("about.whatsNew");
  changelogHead.append(changelogTitle);
  if (latest) {
    const releasePill = document.createElement("span");
    releasePill.className = "about-release-pill";
    releasePill.textContent = `v${latest.version} · ${latest.date}`;
    changelogHead.append(releasePill);
  }
  changelogSection.append(changelogHead);

  if (latest) {
    changelogSection.append(renderEntryList(latest, lang));
  }
  if (older.length) {
    const details = document.createElement("details");
    details.className = "about-older";
    const summary = document.createElement("summary");
    summary.textContent = t("changelog.olderVersions");
    details.append(summary);
    const listWrap = document.createElement("div");
    listWrap.className = "about-older-list";
    for (const entry of older) {
      const group = document.createElement("div");
      group.className = "about-older-entry";
      const heading = document.createElement("h4");
      heading.className = "changelog-subhead";
      heading.textContent = `v${entry.version} · ${entry.date}`;
      group.append(heading, renderEntryList(entry, lang));
      listWrap.append(group);
    }
    details.append(listWrap);
    changelogSection.append(details);
  }

  body.append(updateCard, changelogSection);

  // --- Footer ---
  const footer = document.createElement("footer");
  footer.className = "about-footer";
  const links = document.createElement("div");
  links.className = "about-footer-links";

  const githubBtn = document.createElement("button");
  githubBtn.type = "button";
  githubBtn.className = "about-link-btn";
  githubBtn.textContent = t("about.github");
  githubBtn.onclick = () => void platform.openLink("https://github.com/Shik3i/KoalaChat");

  const releasesBtn = document.createElement("button");
  releasesBtn.type = "button";
  releasesBtn.className = "about-link-btn";
  releasesBtn.textContent = t("changelog.allReleases");
  releasesBtn.onclick = () => void platform.openLink("https://github.com/Shik3i/KoalaChat/releases");

  links.append(githubBtn, releasesBtn);

  const okBtn = document.createElement("button");
  okBtn.type = "button";
  okBtn.className = "primary";
  okBtn.textContent = mode === "whatsnew" ? t("changelog.dismiss") : t("about.close");
  okBtn.onclick = () => closeDialogAnimated(dialog!);
  footer.append(links, okBtn);

  dialog.replaceChildren(head, body, footer);

  const onCancel = (event: Event) => {
    event.preventDefault();
    closeDialogAnimated(dialog!);
  };
  const onBackdropClick = (event: MouseEvent) => {
    if (event.target === dialog) closeDialogAnimated(dialog!);
  };
  const cleanup = () => {
    stopUpdates();
    if (copyTimer !== undefined) {
      window.clearTimeout(copyTimer);
      copyTimer = undefined;
    }
    dialog!.removeEventListener("cancel", onCancel);
    dialog!.removeEventListener("click", onBackdropClick);
    activeCleanups.delete(dialog!);
  };
  activeCleanups.set(dialog, cleanup);

  dialog.addEventListener("cancel", onCancel);
  dialog.addEventListener("click", onBackdropClick);
  dialog.onclose = () => {
    cleanup();
    onDismiss?.();
  };

  if (!dialog.open) dialog.showModal();
  if (options?.focusSection === "changelog") {
    changelogSection.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }
  okBtn.focus({ preventScroll: true });
}

export function openChangelogDialog(platform: Pick<Platform, "openLink">, onDismiss?: () => void) {
  openAboutDialog(platform, onDismiss, { mode: "whatsnew", focusSection: "changelog" });
}
