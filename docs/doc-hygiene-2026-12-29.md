# Dokumentations- und Repository-Hygiene am 29. Dezember 2026

Prüfung aller **91 getrackten Markdown-Dateien** (inkl. `docs/release-notes/`, `extensions/`, `lab/`, `src/extensions/` und `.github/`) sowie aller **390 relativen Links** auf `main` (`0.14.2`, nach Commit `66fb3fc`).

## Ergebnis der Linkprüfung

- **390 relative Links** vor der Bereinigung (91 `.md`-Dateien): **389 gültig**, **1 bekannter toter Link**.
- **434 relative Links** nach der Bereinigung und Aktualisierung (90 `.md`-Dateien): **433 gültig**, **1 bekannter toter Link**.
- Der einzige tote Link bleibt unverändert in [audit-2026-12-06.md](audit-2026-12-06.md) (`production-test-findings.md`, Befunde liegen heute als GitHub Issues vor), weil datierte Berichte gemäß [AGENTS.md](../AGENTS.md) nicht nachträglich umgeschrieben werden.

## Bereinigte Altlasten (**~5,15 MiB** aus dem Arbeitsbaum entfernt)

Der bereits am 4. Dezember 2026 umgesetzte Claude-Design-Prototyp unter `docs/design/design_handoff_koalachat_redesign/` belegte **5.167.001 Bytes** ohne Nutzung in Build, Tests oder Laufzeitcode. Entfernt wurden die nicht mehr referenzierten Prototyp-Dateien (weiterhin in der Git-Historie bis Commit `66fb3fc` erhalten):

- `KoalaChat Redesign (standalone).html` (4.934.660 Bytes)
- `KoalaChat Redesign.dc.html` (106.211 Bytes)
- `support.js` (69.150 Bytes)
- `public/brand/icon.png` (13.256 Bytes)
- `_ds/nocturne-8ab4e1aa-3692-4c7c-b3fb-b4e45c5b3999/` (`styles.css`, `_ds_bundle.js`, 13.329 Bytes)
- `notes/HANDOFF-kurz.md` (7.018 Bytes)
- `PROMPT.md` (3.024 Bytes)

**Bewusst behalten:** `docs/design/design_handoff_koalachat_redesign/README.md` (20.353 Bytes), damit die historischen Links aus [redesign-implementation-2026-12-04.md](redesign-implementation-2026-12-04.md), [redesign-followup-2026-12-04.md](redesign-followup-2026-12-04.md) und `src/style.css:10` gültig bleiben.

## Aktualisierte lebende Dokumentation

| Datei | Änderung |
| --- | --- |
| [desktop-features.md](desktop-features.md) | Stand `v0.14.2` / `main`, Korrektur „sieben Seiten“ → „acht Seiten“ (inkl. `Daten & Profile`), neue Funktionen aus `66fb3fc`, Hinweis auf verworfene DX11/12-/Vulkan-Ebene 2 sowie Link auf `accessibility-fonts` und Entwickler-Guide |
| [architecture.md](architecture.md) | Neue Module (`extension-host.ts`, `call-menu.ts`, `chat-export.ts`, `link-safety.ts`, `model-catalog.ts`, `nl-search-parser.ts`, `prefs-sync.ts`, `room-history.ts`, `extensions/accessibility-fonts/`), Portable-Modus (`data/`/`portable.flag`), `proxyRules`, `setContentProtection` und Verwerfungsvermerk für Overlay-Ebene 2 |
| [release.md](release.md) | Offener Punkt aus [doc-audit-2026-12-28.md](doc-audit-2026-12-28.md) geschlossen: macOS-In-Place-Updater (`desktop/mac-update.cts`) und Portable-Datenmodus ergänzt |
| [../extensions/README.md](../extensions/README.md) | Offener Punkt aus [doc-audit-2026-12-28.md](doc-audit-2026-12-28.md) geschlossen: `whisperModels` (`vad`, `small`, `turbo`), `macWhisper`, `miniLlm` (`llama.cpp` b13718 + `Qwen3-1.7B-Q4_K_M.gguf`) sowie Links auf `accessibility-fonts` und Entwickler-Guide ergänzt |
| [network-connections.md](network-connections.md) | `proxyRules`, `forceTurnRelay` und Hinweis auf kopierbare Links im Modell-Katalog ergänzt |
| [macos.md](macos.md), [parity.md](parity.md), [matrix-api.md](matrix-api.md) | Versions-/Datumszeilen auf `0.14.2` (`main`) aktualisiert |
| [../README.md](../README.md) | Links auf Erweiterungen und Community-Guide unter „Weiterarbeiten“ ergänzt |
| [README.md](README.md) | Bereinigung von `docs/design/` vermerkt, überholte Pläne klar als historisch gekennzeichnet, diesen Bericht eingetragen |

## Bewusst **nicht** gelöscht

- **26 bestehende datierte Berichte & Audits** (plus dieser Bericht = 27 Einträge unter „Berichte und Audits“ in [docs/README.md](README.md)): unveränderliche Projekt-Historie gemäß [AGENTS.md](../AGENTS.md).
- **38 Release Notes** (`docs/release-notes/*.md`): Versionshistorie ab `0.1.0`.
- **Alte Planungsstände** ([implementation-plan.md](implementation-plan.md), [desktop-next-roadmap.md](desktop-next-roadmap.md)): im Index als historische Planstände markiert, damit Verweise aus `product-design-audit-2026-12-04.md` intakt bleiben.
- **Kleine Einzeldateien** (`.github/pull_request_template.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `lab/external-accounts/README.md`, `src/extensions/*/README.md`): alle aktiv genutzt und aktuell.

## Optionale nächste Hygiene-Schritte

- Falls gewünscht, können ältere abgeschlossene Dezember-Audits und `docs/design/` später in einen Unterordner `docs/archive/` verschoben werden (erfordert bewusste Entscheidung, da dann historische Links angepasst oder Umleitungen gepflegt werden müssten).
- Der in `extensions/README.md` genannte Erweiterungskatalog-Ablauf (3. März 2027) sollte rechtzeitig neu signiert werden.
- `desktop/native/overlay/` kann nach endgültiger Absage an das DX11/12-/Vulkan-Overlay perspektivisch entfernt werden, falls das Protokoll-Crate nicht mehr für einen späteren Wiederanlauf behalten werden soll.
