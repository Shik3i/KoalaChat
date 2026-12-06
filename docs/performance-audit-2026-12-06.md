# Performance- und System-Freeze-Audit (6. Dezember 2026)

Vollständiges Audit und Umsetzung über alle Schichten der Electron-Anwendung (Main-Prozess, nativer Whisper-Starter, Tresor-I/O, Matrix/Sync/Krypto/Indizes, Renderer/DOM/Medien, GPU/Koala/WebRTC, Chat-Layout & Einstellungen).

## Auslöser und Hauptursache

Bei Raumstatistiken mit 50.000+ Nachrichten und aktivem Sync griffen vier Engpässe ineinander:

1. **Statistik-Pagination in `room.getLiveTimeline()` (`O(N²)` + Dauer-Leak):** `openStatistics` paginierte je 200 Events dauerhaft in die Live-Timeline (`src/room-stats-view.ts`, `src/matrix.ts`). Jede Seite löschte den Raum-Snapshot und löste volle Snapshot-Neubauten, `SearchIndex.ingest` (`O(Räume × 4.000)`), `TimelineCache` und `analyseRoom` auf dem UI-Thread aus; die 50.000 Events blieben danach dauerhaft im Raum-State.
2. **Synchrone Tresor-Schreibstürme + Windows Defender:** `ProfileVault` verschlüsselte bis 8 MiB synchron und schrieb mit `writeFileSync(..., { flush: true })` + `renameSync` im 180–350-ms-Takt, während `protectedVault.configured` bei jedem IPC-Aufruf synchron `existsSync` ausführte.
3. **Ungedrosselte `whisper-cli.exe`:** Start ohne `BELOW_NORMAL_PRIORITY_CLASS`, ohne `-t` Thread-Limit und ohne CPU-Rate-Limit bei bis zu 300 s Laufzeit sowie 71-MiB-Re-Hash und rekursiver NTFS-ACL-Neuschreibung pro Transkription.
4. **Renderer-/GPU-Last:** `0 %`-Trefferquote im `WeakMap<Message, string>`-Cache bei Typing/Receipts, `canvas.getClientRects()` auf jedem `wheel`/`keydown`, `140–176 MB` unbereinigte Koala-Texturen, `VideoEncoder.isConfigSupported(..., "prefer-hardware")` 2 s nach Start sowie unaufgeräumte `E2EEWorker`/Canvas/AudioContext-Instanzen.

## Umgesetzte Maßnahmen (Phase 1–7)

- **Phase 1 — Streaming-Statistik-Engine (`src/connector.ts`, `src/matrix.ts`, `src/room-stats.ts`, `src/room-stats-worker.ts`, `src/room-stats-view.ts`):**
  - `MatrixConnector.streamRoomHistory` paginiert `/messages` direkt mit kurzlebigen `MatrixEvent`-Instanzen (25er-Entschlüsselungschunks) ohne Mutation von `room.getLiveTimeline()`.
  - `StatsAccumulator` im Web Worker (`room-stats-worker.ts`) mit kompakten Typed Arrays (`Float64Array` / `Uint32Array`), Wort-Pruning (`> 100.000`), gedeckeltem Antwort-Reservoir (`4.096`), Top-5-Puffer und `O(1)`-Mitgliedsnamen-Lookup. Das feste 50.000-Limit wurde entfernt.
- **Phase 2 — Electron Main, Async Tresor & Whisper-Sandbox (`desktop/profile-vault.cts`, `desktop/main.cts`, `desktop/native/whisper-sandbox.cs`, `desktop/whisper-extension.cts`, `desktop/ocr-extension.cts`, `desktop/map-tiles.cts`, `desktop/llm.cts`, `desktop/extension-download.cts`, `desktop/app-update.cts`):**
  - Gecachtes `configured`-Flag, asynchrones `atomicWriteAsync` mit Per-Key-Coalescing-Queue (`writeAsync`), selektives `flush` nur für Sicherheits-/LLM-Daten, asynchrone Tresor-Migration (`enable()`), Concurrency-Limits für Anhänge (`2`), `llm:embed` (`2`) und `llm:transcribe` (`1`), 32-ms-Delta-Batching für `llm:stream`, Index-Scanner für SSE, 256-KiB-Write-Buffering bei Downloads, 20-MiB-Tile-Budget mit Deduplizierung, gedrosseltes `window.on("move")` und gecachtes `platform:badge`.
  - `whisper-sandbox.cs` nutzt `BELOW_NORMAL_PRIORITY_CLASS`, `JobCpuRateControl` (70 % Cap), `-t` (halbe Kernanzahl) und prüft vorhandene NTFS-ACLs vor `SetAccessControl`; `whisper-extension.cts` & `ocr-extension.cts` cachen SHA-256 per `size:mtimeMs`.
- **Phase 3 — Matrix-Sync & Indizes (`src/matrix.ts`, `src/search-index.ts`, `src/timeline-cache.ts`, `src/semantic-index.ts`, `src/main.ts`):**
  - `scheduleRender` statt synchronem `render()` für Zweitkonten, 1.000-ms-Draft-Debounce, verzögertes `markAllTrackedUsersAsDirty()` nach `SyncState.Prepared`, `ensureRoomMembers` nur für den aktiven Raum, In-Place-Patching volatiler Typing-/Unread-Metadaten, `stop()`-Cleanup.
  - `SearchIndex` mit `roomKeys`-Sekundärindex (`O(Nachrichten im Raum)`), `WeakSet`-Snapshot-Cache, inkrementellem Byte-Tracking und 3-s-Debounce; `TimelineCache` mit 2,5-s-Debounce und O(1)-Größenschätzung; `SemanticIndex` mit 250-ms-Pause zwischen Batches und 5-s-Save-Queue.
- **Phase 4 — Renderer, Medien & Speicherlecks (`src/virtual-timeline.ts`, `src/timeline-item.ts`, `src/assistant-panel.ts`, `src/llm-ui.ts`, `src/image-editor.ts`, `src/pdf-view.ts`, `src/whisper-tools.ts`, `src/media-cache.ts`, `src/attachment-queue.ts`, `src/main.ts`):**
  - Stabiler 500-Einträge-LRU-`formattedCache` (inkl. Bot-Rich-HTML), 0,5-px-Epsilon im `VirtualTimeline`-`ResizeObserver`, 32-KB/500-Zeilen-Limit für `hljs.highlight`, 200-ms-Preview-Debounce, Early-Return in versteckten Member-/Media-Panels, Re-entrancy-Guard in `sweepExpiredMessages`.
  - In-Place-Streaming ohne doppeltes `DOMPurify` in `assistant-panel.ts` und `llm-ui.ts`; kein automatischer Voll-Video-Download ohne Poster; 5-MiB-Einzeldatei-Cap in `MediaCache`; Bounding-Box-`getImageData` und Close-Cleanup in `image-editor.ts`; max. 2 parallele PDF-Seiten + `page.cleanup()`; gechunkte `toSpeechWav`-Schleife; `dispose()` in `attachment-queue.ts`.
- **Phase 5 — GPU, Koala, WebRTC, Audio, CSS & Bundle (`src/koala/*`, `src/rtc-calls.ts`, `src/calls.ts`, `src/sounds.ts`, `src/voice-ui.ts`, `src/style.css`, `vite.config.ts`):**
  - Lazy `warmUpWebRtc()`, 32-MiB-Koala-Atlas-Budget + `releaseUnusedSheets()`, Entfernung von `canvas.getClientRects()` in `animator.ts`, `disposeKoala` für Splash & Gruppenanruf-Kacheln, `E2EEWorker.terminate()` + `matrixRTC?.removeAllListeners?.()`, Stopp verspäteter `MediaStream`-Tracks, gemeinsamer `AudioContext`, `OfflineAudioContext` für `decodePeaks`, Pause von `trust-pulse` bei Hintergrundfenster, `#app.has-sidebar`, `livekit`-Chunk-Split (Main-Bundle von 1.171 kB auf 672 kB reduziert).
- **Phase 6 — Schwebende Chatbox, Bottom-Scroll & Avatar-Rail-Sidebar (`src/workspace.ts`, `src/preferences.ts`, `src/sidebar-layout.ts`, `src/style.css`, `src/main.ts`):**
  - `#composer-dock` schwebt unten über `#timeline`, `#jump-bottom` schwebt unabhängig rechts über dem Composer, `--composer-clearance` via `ResizeObserver` hält die letzte Nachricht vollständig sichtbar.
  - Ziehen der Sidebar unter `150 px` rastet in den `72 px`-Avatar-Rail-Modus (`data-sidebar-rail="true"`) ein.
- **Phase 7 — Einstellungen (`src/settings.ts`, `src/style.css`):**
  - Gecachter und 120-ms-entprellter Suchindex in `#settings-search`, `AbortController`-Cleanup für `devicechange`/`onLocaleChange` sowie klarere Karten-/Abstandsstruktur.

## Verifikation

- `npm run typecheck`: bestanden (0 Fehler).
- `npm run build` (inkl. `whisper-sandbox.cs` & `vite build`): bestanden.
- `npx playwright test test/room-stats-stress.spec.ts test/audit-lifecycle.spec.ts`: 11/11 bestanden (inkl. 200.000-Nachrichten-Stresstest für `StatsAccumulator` in 614 ms).
- `node scripts/benchmark-timeline.mjs --check`: bestanden (100 Nachrichten: **11,20 ms** Median / **11,50 ms** p95; 1.000 Nachrichten: **11,10 ms** Median / **11,20 ms** p95; 5.000 Nachrichten: **11,25 ms** Median / **16,70 ms** p95; Reply-Sprung, Pfeiltastennavigation und Scrollposition nach Raumwechsel bestanden).
