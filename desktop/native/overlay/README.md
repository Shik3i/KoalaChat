# KoalaChat Native In-Game Overlay (DirectX 11/12 & Vulkan)

KoalaChat nutzt eine **zweistufige Overlay-Architektur** nach modernem Best-Practice-Ansatz:

1. **Ebene 1 — Transparentes Always-on-Top-Overlay (aktiv, Windows & macOS):**
   - Implementiert in `desktop/overlay-window.cts` + `overlay.html`.
   - `alwaysOnTop: "screen-saver"`, klick-durchlässig (`setIgnoreMouseEvents(true, { forward: true })`), ohne Fokusverlust.
   - Funktioniert sofort mit Borderless-Fullscreen- und Fenstermodus-Spielen sowie Multi-Monitor-Setups — ohne DLL-Injektion und mit 0 % Anti-Cheat-Risiko.

2. **Ebene 2 — Optionaler nativer DirectX 11/12 & Vulkan Companion-Hook (VERWORFEN — Stand 29.12.2026):**
   > **Status: Bewusst verworfen / wird bis auf Weiteres nicht umgesetzt.**
   > Grund: Hohes **Anti-Cheat-Risiko** (Vanguard, EAC, BattlEye können DLL-Injektionen bzw. Grafik-Layer blockieren oder zu Kontosperren führen), Antiviren-Fehlalarme, Treiber-/Crash-Risiken und unverhältnismäßiger Wartungsaufwand je DX/Vulkan-Version. Außerdem fehlen EV-Code-Signing-Zertifikate für signierte Hook-DLLs. Stattdessen wird ausschließlich **Ebene 1** (Always-on-Top-Overlay ohne Injektion, inkl. geplantem interaktiven Modus und Auto-Spielerkennung) weiter ausgebaut. Das bestehende Protokoll-Crate (`src/lib.rs`) bleibt rein archiviert/dokumentiert.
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
