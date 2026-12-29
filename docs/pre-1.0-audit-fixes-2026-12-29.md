# Pre-1.0 Audit-Verifikation & Behebungen (29. Dezember 2026)

Dieser Bericht protokolliert die Verifikation und Umsetzung des Pre-1.0-Fehleraudits (Ausgangsstand `0.14.2` / `66fb3fc`) in drei Wellen (`d31290b`, `36dd780`, Wave 3). Gemäß [AGENTS.md](../AGENTS.md) bleiben frühere datierte Berichte unverändert.

## 1. Behobene `P0`-Blocker

| ID | Status | Umsetzung |
| --- | --- | --- |
| **`DATA-01`** | **Behoben** (`d31290b`) | `desktop/native/setup.cs`: `IsPortableTarget()` schützt `portable.flag` und `data/` sowohl in `Install()` als auch in `Remove()`. Zusätzlich `NormalizeTarget()` gegen Trailing-Backslash (`BUG-15`) und echtes Streaming-Byte-Limit statt `entry.Length` (`DATA-09`). |
| **`DATA-02`** | **Behoben** (`d31290b`) | `desktop/profile-vault.cts`: `drainAll()` & `cancelPrefix()`. `desktop/main.cts`: `profile-protection:enable` und `vault:remove-profile` warten auf `mediaCacheWrites`, `protectedVault.drainAll()` und laufende Transkript-/Spool-Jobs. |
| **`REL-01`** | **Behoben** (`d31290b`) | Neuer automatischer Workflow `.github/workflows/ci.yml` (`on: [push, pull_request]`: `npm ci`, `npm audit --audit-level=high`, `git diff --check`, `typecheck`, `build`, `playwright --project=unit`). `scripts/release-local.mjs` führt vor dem Signieren `build`, Unit-Tests und `npm run verify` aus. |

## 2. Behobene `P1`-Befunde

| ID | Status | Umsetzung |
| --- | --- | --- |
| **`SEC-01`** | **Behoben** (`d31290b`) | Gemeinsames `openSafeExternalLink(url, displayText)` in `src/main.ts` für `.message-body a[href]` **und** `openExternalLink` (inkl. sicherem `decodeURIComponent` auf `matrix.to`, `BUG-23`). |
| **`SEC-02`** | **Behoben** (`d31290b`) | Wire-Guard `allowPlaintextRoom` in `src/matrix.ts` ist fail-closed bei `client.getRoom(roomId) === undefined`. |
| **`SEC-03`** | **Behoben** (`d31290b`) | `clearSessionMemory()` leert `overlayWindow`, `approvedCallHosts`, `pendingDeepLinks` und schließt `recordings`; `desktop/overlay-window.cts` reagiert auf `powerMonitor` `lock-screen`. |
| **`SEC-04`** | **Behoben** (`d31290b`) | `src/settings-file.ts` von Denylist auf strikte **Allowlist** (`portableKeys satisfies ReadonlyArray<keyof Preferences>`) umgestellt — `proxyRules`, `contentProtection`, `stripMediaMetadata`, `forceTurnRelay`, `developerMode`, `transcriptAuto`, `contactNotes` u. a. bleiben gerätegebunden. |
| **`SEC-05`** | **Behoben** (`d31290b`) | `vite.config.ts` injiziert ein `<meta http-equiv="Content-Security-Policy">` als Web-Fallback in `index.html`. |
| **`DATA-03`** | **Behoben** (`36dd780`) | `pendingSendQueue` nutzt `roomStateKey()` und stellt wartende Einträge bei Sendefehler sichtbar in ihren Raum-Draft zurück. |
| **`DATA-04`** | **Behoben** (`36dd780`) | Auto-Split `partOp` übernimmt `accountId` und `expiresAt` und behält `current.pending` bei transienten Fehlern (für Idempotenz über `txnId`). |
| **`DATA-05`** | **Behoben** (`36dd780`) | `desktop/call-recordings.cts` trennt Aufnahmen pro Profil-Unterordner und fängt Schreibfehler in `rec.chain` ab; `desktop/main.cts` prüft `!active` in `append`/`finish` und wartet in `before-quit` bis zu 2 s auf `recordings.closeAll()`. |
| **`BUG-01`** | **Behoben** (`36dd780`) | `syncedPrefsAccountDataType` in `src/prefs-sync.ts` auf `net.shik3i.koala.preferences.v1` angeglichen; Remote-Preferences werden nach `connector.ready` einmalig eingelesen und angewendet. |
| **`BUG-03`** | **Behoben** (`36dd780`) | `logout()` ruft `sessionConnector.logout()` **vor** `registry.stopAll()` auf; `removeProfile()` meldet alle Konten ab und ruft `clearProfileCrypto()` für alle Konten auf. |
| **`BUG-04`** | **Behoben** (`36dd780`) | `disconnect(userId)` nutzt `registry.getAccount(userId)?.logout()` (kein stiller Fallback auf Primärkonto). |
| **`BUG-05`** | **Behoben** (`36dd780`) | `AttachmentQueue.waitingCount()` schließt `isVoice`-Einträge aus. |
| **`BUG-06`** | **Behoben** (`36dd780`) | `RtcCallManager.stop()` entfernt nur die eigenen Listener per `.off(...)` statt `removeAllListeners()`. |
| **`BUG-07`** | **Behoben** (`36dd780`) | `src/room-stats-view.ts` sichert `const abort = streamAbort;` lokal vor `await`. |
| **`BUG-08`** | **Behoben** (`36dd780`) | `removeMessage()` friert `selected.accountId` vor `await confirmAction(...)` ein. |
| **`BUG-09`** | **Behoben** (`36dd780`) | `resolveToastAvatar()` liest über `getCachedMediaBlob(...)` statt CSP-blockiertem `fetch(objectUrl)`. |
| **`REL-02`** | **Behoben** (`36dd780`) | `flushOutbox()` nutzt exponentielles Backoff + Isolierung permanenter Fehler und läuft nicht mehr in `render()`; `sweepExpiredMessages()` nutzt denselben `removing`-Key/`state.redactions` wie `removeMessage()` und prüft `threadReplies`. |
| **`REL-03`** | **Behoben** (`36dd780`) | `AccessTokenRefresher` prüft `stopped` nach jedem `await`; `SessionLoggedOut` ruft `connector.stop()` auf. |
| **`REL-04` / `SEC-09`** | **Behoben** (`36dd780`) | `desktop/mini-llm-extension.cts` ergänzt `child.once("error", ...)` und übergibt `LLAMA_API_KEY` per Environment statt `--api-key`-CLI-Argument. |

## 3. Behobene `P2`-/Hygiene-Befunde (Wave 3)

- **`SEC-06`** (`d31290b`): `if (appLocked) return;` in `onOpenRoom` und `onOpenUpdate`.
- **`SEC-08`**: `secureLlmBaseUrl` / `isUnsafeHttpLlmHost` in `desktop/llm.cts` unwraps IPv4-mapped IPv6 (`::ffff:...`) und sperrt Link-Local/Metadaten-IPs auch für `https://`.
- **`SEC-10` / `SEC-15`**: `!active`-Guard in `extensions:mini-llm-uninstall`; PNG-IHDR-Dimensionen-Prüfung (`<= 8192×8192`, `<= 32 MP`) in `platform:copy-image`.
- **`SEC-11` / `SEC-16`** (`d31290b`): `custom-asset` verlangt `active && !protectedVault.locked`; `setPermissionRequestHandler` verweigert `media`/`display-capture` bei gesperrtem Tresor.
- **`DATA-06` / `BUG-13`**: `TranscriptSession.retryFailed()` erhält `overlapMs`/`source`; fehlgeschlagenes `audioWorklet.addModule()` schließt `AudioContext` und setzt `loading` zurück.
- **`BUG-22` / `EDGE-01`**: `NotificationTracker` respektiert `rule.notifyMode` gegenüber globalem `mode`, verhindert `@alice`→`@alice2`-Fehlmatches und prüft `selectedRoomId` bei `focusedOnRoom`.
- **`PERF-02`**: `downloadGifBytes()` streamt mit Byte-Limit, Timeout und `redirect: "error"`.
- **`BP-01`**: Ablaufdatum in `docs/release.md` (`30. Juni 2027`), GIF-Hinweis in `docs/network-connections.md`, Kommentar in `.github/dependabot.yml`.
- **Bereits früher behoben (`85eadc4`):** `BP-03` hardcoded `us.aws.cdn.hf.co` in `desktop/extension-download.cts` durch `HF_REDIRECT_ORIGINS` ersetzt.

## 4. Bewusst geprüft & offen / Release-Entscheidungen

- **`DATA-09` (`prerelease: true`):** **Absichtlich beibehalten**, da alle bisherigen KoalaChat-Alpha-Releases als GitHub Pre-Releases veröffentlicht werden (`scripts/release-local.mjs`). Erst ab `1.0.0` Stable auf `prerelease === false` einschränken.
- **`BUG-02` (Desktop-GIF-Suche via Main-IPC):** Dokumentiert in `docs/network-connections.md`; erfordert eine eigene Main-IPC-Route analog `desktop/llm.cts` (mit `net-guard`).
- **`BUG-10` (Main-Prozess-Proxy):** `proxyRules` wirkt derzeit auf Chromium `session.defaultSession`; volles Node-/IPC-Proxy-Tunneling bleibt eigenes Arbeitspaket.
- **`REL-05` (ASAR-Integrity, Windows-Authenticode, macOS-Notarisierung):** Externe Zertifikats-/Release-Infrastruktur-Entscheidung vor `1.0.0`.
- **Restliche `P2`/`P3`-Items** (z. B. `SEC-07`, `SEC-12`–`SEC-14`, `DATA-07`–`DATA-08`, `BUG-12`/`14`/`16`–`21`/`24`–`28`, `PERF-01`/`03`–`06`, `REL-06`/`07`, `OBS-01`–`05`, `ARCH-01`, `DEP-01`/`02`) sind als gezielte Folge-Commits/Hardware-Abnahme eingeplant.
- **Laufende Abnahme:** Manuelle Hardware-Prüfung (physischer Mac, Element-Web-/Element-X-Interop, Föderation, Screenreader).
