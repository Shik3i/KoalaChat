# Barrierefreie Schriften – Vorlage für optionale Asset-Erweiterungen

Diese Erweiterung ist die **Referenzvorlage** für große optionale Pakete gemäß [`AGENTS.md`](../../../AGENTS.md) und [`extensions/README.md`](../../../extensions/README.md). Es liegen **keine** Font-Binärdateien im Haupt-Repository oder Installer.

## Enthalten

- [`fonts.ts`](fonts.ts): Metadaten, Lizenzhinweise, WOFF2-Magic-Prüfung (`isValidWoff2`) und Fallback-Stacks für:
  - **Atkinson Hyperlegible** (Braille Institute) — Lizenz: **SIL Open Font License 1.1 (`OFL-1.1`)**
  - **OpenDyslexic** (Abelardo Gonzalez) — Lizenz: **OpenDyslexic 1.0** (permissiv, Bitstream-Vera-Basis)
- [`index.ts`](index.ts): Opt-in `KoalaExtension` (`enabledByDefault: false`), die über die Befehlspalette (`Strg+P`) die verfügbaren Pakete, Lizenz-Links und das lokale Anwenden des Font-Stacks öffnet.

## Dateien & Prüfung

```powershell
npx playwright test test/extensions-and-option-a.spec.ts
```

Sobald ein signierter Katalog v2 (`docs/extension-modding-audit-2026-12-29.md`) aktiv ist, können die zugehörigen WOFF2-Dateien inkl. beiliegender `OFL.txt`-/`LICENSE`-Dateien mit SHA-256-Prüfung getrennt geladen werden.
