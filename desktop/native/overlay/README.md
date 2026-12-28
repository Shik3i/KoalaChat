# KoalaChat Native In-Game Overlay (DirectX 11/12 & Vulkan)

KoalaChat nutzt eine **zweistufige Overlay-Architektur** nach modernem Best-Practice-Ansatz:

1. **Ebene 1 — Transparentes Always-on-Top-Overlay (aktiv, Windows & macOS):**
   - Implementiert in `desktop/overlay-window.cts` + `overlay.html`.
   - `alwaysOnTop: "screen-saver"`, klick-durchlässig (`setIgnoreMouseEvents(true, { forward: true })`), ohne Fokusverlust.
   - Funktioniert sofort mit Borderless-Fullscreen- und Fenstermodus-Spielen sowie Multi-Monitor-Setups — ohne DLL-Injektion und mit 0 % Anti-Cheat-Risiko.

2. **Ebene 2 — Optionaler nativer DirectX 11/12 & Vulkan Companion-Hook (Architektur & Wire-Protokoll):**
   - Das versionierte Binärprotokoll liegt als getestetes Rust-Crate in diesem Ordner (`src/lib.rs`).
   - Transport: Windows Named Pipe `\\.\pipe\koalachat-overlay-v1` (aktueller Benutzer, restriktive DACL).
   - Empfohlene Hook-Bibliotheken für den separaten, signierten Companion-Prozess:
     - **DirectX 11/12:** `IDXGISwapChain::Present` / `IDXGISwapChain1::Present1` (z. B. via `minhook` oder `detours`) + ImGui/Direct2D-Render-Pass.
     - **Vulkan:** Offizieller Implicit Vulkan Layer (`VK_LAYER_KOALACHAT_overlay`) über `vkQueuePresentKHR` — kein Memory-Patching nötig!
   - **Anti-Cheat- & Sicherheitshinweis:**
     - Exklusive Injektion nur auf ausdrückliche Opt-in-Freigabe **pro Spiel** (`overlayHookMode: "native"`).
     - Signierte DLLs (Authenticode / EV-Code-Signing) sind für Anti-Cheat-Kompatibilität (EAC, BattlEye, Vanguard) zwingend erforderlich.
     - Nie ins Renderer- oder Electron-Main-Prozessmodell injizieren; ein Hook-Absturz darf KoalaChat nicht mitreißen.

## Prüfung des Protokoll-Crates

```sh
cd desktop/native/overlay
cargo test
```
