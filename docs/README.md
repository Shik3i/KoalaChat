# Dokumentation

Einstieg ist das [README](../README.md). Diese Übersicht ordnet die Dokumente nach Zweck. Aktuelle Anleitungen beschreiben den heutigen Stand. Pläne beschreiben vorgesehene Arbeit. Berichte und Audits halten einen datierten Prüfstand fest. Ihre Messwerte und Befunde werden nicht nachträglich umgeschrieben. Spätere Korrekturen stehen in neueren Berichten oder in den aktuellen Anleitungen.

## Aktuelle Anleitungen

| Dokument | Inhalt |
| --- | --- |
| [Contributor-Einstieg](../CONTRIBUTING.md) | Voraussetzungen, Labor, Testkonten, Prüfbefehle, Paketierung und Beitragsablauf |
| [Regeln für Coding-Agenten](../AGENTS.md) | Arbeitsbaum, Architekturgrenzen und Prüfungen |
| [Architektur](architecture.md) | Electron Main, Preload, Renderer, Matrix, Tresor, Erweiterungen und Tests |
| [Desktop-Funktionsübersicht](desktop-features.md) | Implementierter Desktop-Umfang und bekannte Grenzen |
| [KoalaChat unter macOS](macos.md) | Bauen, installieren, Unterschiede zu Windows und offene Abnahme |
| [Matrix-Funktionsstand](matrix-api.md) | Implementierte Matrix-Abläufe und offene Gegenstellen, darunter eine historische Bestandsaufnahme vom 29. November 2026 |
| [Laufzeit und Labor](dependencies.md) | Gepinnte Pakete und Synapse-Image, Versionsabgleich vom 26. Dezember 2026 (Node `26.15.1`, Electron `45.8.2`, Synapse `v1.167.0`) |
| [Netzwerkverbindungen](network-connections.md) | Welche Dienste KoalaChat wann kontaktiert und wie das erzwungen wird |
| [Desktop-Release](release.md) | Release-Ablauf (Windows lokal + macOS-Workflow), Schlüsselverwahrung, Rotation und Codesignatur |
| [Erweiterungen](../extensions/README.md) | Whisper (inkl. VAD-/Qualitätsmodelle), OCR, lokales Mini-LLM, signierter Erweiterungskatalog und Herkunft der Upstream-Dateien |
| [Community-Erweiterungen entwickeln](community-extensions.md) | Entwickler-Leitfaden für sichere Renderer-Erweiterungen, Asset-/Modell-Pakete und PR-Checkliste |
| [Externe Testkonten](../lab/external-accounts/README.md) | Live-Tests gegen getrennte Konten auf einem externen Homeserver |
| [Gestaltung der Desktop-Standardansicht](desktop-interface-design.md) | Interaktionsmodell und Sichtbarkeitsregeln der Oberfläche |
| [Sicherheit](../SECURITY.md) | Schutzmaßnahmen und Meldeweg |

## Pläne und Abnahme

| Dokument | Stand |
| --- | --- |
| [Plattformparität und Abnahme](parity.md) | Abnahmematrix mit Labornachweis vom 29. November 2026 und geplanten Prüffällen |
| [Implementierungsplan](implementation-plan.md) | *Historischer Planstand* ab dem Desktop-Audit vom 29. November 2026 mit Umsetzungsvermerken |
| [Nächste Desktop-Meilensteine](desktop-next-roadmap.md) | *Historischer Planstand* vor der Alpha (Stand 3. Dezember 2026); aktueller Plan steht in der Feature-Roadmap unten |
| [Feature-Roadmap & Entscheidungen](feature-roadmap-2026-12-29.md) | Phasenplan 1–6 aus dem 119-Punkte-Audit (inkl. Verwerfung von Vulkan/DX11-Overlay & Stereo-Mikro), Stand 29. Dezember 2026 |

## Laufender Produktivtest

Befunde aus dem Alltag stehen als Issues im Tracker, nicht als Dokument im Repo: [offene Befunde aus dem Produktivtest](https://github.com/Shik3i/KoalaChat/issues?q=is%3Aissue+is%3Aopen). Die Nummern `F-01` bis `F-34` stehen im Titel, damit sich Einträge eindeutig zitieren lassen. Behobene Befunde sind dort nicht abgelegt, sondern in den [Release Notes](release-notes/).

## Berichte und Audits

| Dokument | Datum | Status |
| --- | --- | --- |
| [Benchmark-Messreihen](performance.md) | 29. November bis 2. Dezember 2026 | Messreihen. Spätere Messungen stehen in den Audits vom 3. Dezember. |
| [Performance- und Sicherheitsaudit](desktop-performance-security-audit.md) | 3. Dezember 2026 | Erstaudit. Korrekturen siehe Folgeaudit und Meilensteine. |
| [Folgeaudit](desktop-followup-audit.md) | 3. Dezember 2026 | Behobene Befunde und verbleibende Abnahmegrenzen |
| [Design-Übergabe](design-handoff.md) | 3. Dezember 2026 | Design-System in Claude, UI-Screenshots, Rückweg in den Code *(README unter `docs/design/design_handoff_koalachat_redesign/` erhalten; 5,15-MiB-Prototyp am 29. Dezember 2026 entfernt)* |
| [Repository-Hygiene](repository-cleanup-2026-12-03.md) | 3. Dezember 2026 | Bestand, Bereinigung, Einstieg und offene Repository-Entscheidungen |
| [Produkt- und Interface-Audit](product-design-audit-2026-12-04.md) | 4. Dezember 2026 | Feature- und Design-Befunde, Streichliste, Roadmap 0.2 → 1.0, Quick Wins |
| [Briefing Design-Überarbeitung](design-overhaul-brief-2026-12-04.md) | 4. Dezember 2026 | Ist-Stand nach Audit, Screenshot-Liste, Aufgaben und Randbedingungen für Claude Design |
| [Umsetzung Redesign](redesign-implementation-2026-12-04.md) | 4. Dezember 2026 | Was aus der Claude-Design-Übergabe umgesetzt ist, Abweichungen und offene Punkte |
| [Redesign: offene Seiten](redesign-followup-2026-12-04.md) | 4. Dezember 2026 | Erweiterungen & KI als Karten, Darstellungsoptionen, „Dieses Gerät“, Personenseite |
| [Audit vor Release 0.2.0](release-audit-2026-12-04.md) | 4. Dezember 2026 | Sicherheit, Edge Cases, Performance und Abhängigkeiten vor 0.2.0 |
| [Härtung vor dem Produktivtest](hardening-2026-12-04.md) | 4. Dezember 2026 | OAuth/MAS, Anruf- und Verifizierungs-Interop mit Element, Schlüsselverteilung, Push-Regeln, Grenzen bei Element X |
| [MatrixRTC-Anrufe](matrixrtc-2026-12-04.md) | 4. Dezember 2026 | Element-Call/Element-X-kompatible Anrufe über LiveKit mit Medien-E2EE, Netzwerkfreigaben, Labor und Interop-Nachweis |
| [UI- und Bewegungsaudit](ui-motion-audit-2026-12-05.md) | 5. Dezember 2026 | Einfrieren beim ersten Anruf, Bewegung an allen Oberflächen, ruhige Raumliste, Koala-Prüfung mit echten Eingaben |
| [Gesamtaudit](audit-2026-12-06.md) | 6. Dezember 2026 | Sicherheit, Performance, Edge Cases, Use Cases und Komfort; Hinweis: der alte Link auf `production-test-findings.md` ist veraltet (Befunde liegen heute als GitHub Issues vor) |
| [Performance- und Freeze-Audit](performance-audit-2026-12-06.md) | 6. Dezember 2026 | Streaming-Statistiken (500k+ Nachrichten), asynchroner Tresor, Whisper-Drosselung, Renderer-/GPU-/Leak-Fixes, schwebender Composer und Avatar-Rail |
| [Audit 0.6.2](audit-2026-12-11.md) | 11. Dezember 2026 | Offene Issues, Sicherheit (S-02/S-03, SFU-Freigabe, App-PIN), große Räume, Ungelesen-Logik, Fensterscrollen, Implementierungsplan |
| [Umsetzung 0.7.0](implementation-0.7.0-2026-12-11.md) | 11. Dezember 2026 | Was aus dem Audit umgesetzt wurde, Prüfstand und offene Abnahme |
| [Gesamtaudit 0.7.1 → 0.7.2](audit-2026-12-13.md) | 13. Dezember 2026 | Komplettes Code-Audit (Main, Matrix/E2EE, Renderer, Web/PWA, A11y, Ops) und direkte Korrekturen für 0.7.2 |
| [Release-Audit](release-audit-2026-12-20.md) | 20. Dezember 2026 | Priorisierte Befunde zu Mitschrift, Datenschutz, Oberfläche und MatrixRTC-Statistik mit Abnahmekriterien |
| [Mitschrift im Release-Kandidaten](mitschrift-release-kandidat-2026-12-20.md) | 20. Dezember 2026 | Umsetzung der P0-Befunde, Live-Mitschrift, echte Sprach-Fixtures und verbundenes MatrixRTC-Labor |
| [Voice-Avatare und Whisper-Qualität](voice-avatare-2026-12-20.md) | 20. Dezember 2026 | Mikrofonzuordnung, Sprechrahmen, Koala-Auswahl und Verbesserungsoptionen für die Transkription |
| [Whisper-Qualität in 0.11](whisper-qualitaet-0.11.md) | 20. Dezember 2026 | Live-Audioaufbereitung, Modelle, zweiter Durchlauf und Wortfehlermessung |
| [Performance-, Bug- und Security-Audit](audit-2026-12-26.md) | 26. Dezember 2026 | Lesendes Gesamtaudit (`0.13.3` / `3fee778`): IPC/CSP/SSRF, Lifecycle, Cache, `livekit`-Preload, Benchmarks und Umsetzungsplan |
| [Dokumentationsaudit](doc-audit-2026-12-28.md) | 28. Dezember 2026 | Prüfung aller 82 `.md`-Dateien & 438 Links sowie Aktualisierungsstand für `0.13.9` / `improve-customization` |
| [Audit: Whisper, NL-Suche & Embedded Mini-LLM](ai-whisper-search-audit-2026-12-29.md) | 29. Dezember 2026 | Befunde, Phasenplan und Umsetzung zu Whisper-Qualität, natürlicher Chat-/Einstellungssuche und GBNF/Caching für das Embedded-Modell |
| [Audit: Extensions, Updates & Modbarkeit](extension-modding-audit-2026-12-29.md) | 29. Dezember 2026 | Befunde zu `extensions:update` (`mini-llm`), Resume/Retry, Schema v2, `statfs`, `ExtensionHost` und sicherer Community-Modbarkeit |
| [Dokumentations- und Repository-Hygiene](doc-hygiene-2026-12-29.md) | 29. Dezember 2026 | Linkprüfung (91 `.md`-Dateien), Entfernung des 5,15-MiB-Redesign-Prototyps und Abgleich der lebenden Doku auf `0.14.2` |
| [Pre-1.0 Audit-Verifikation & Fixes](pre-1.0-audit-fixes-2026-12-29.md) | 29. Dezember 2026 | Verifikation und Behebung der P0-/P1- und ausgewählter P2-/Hygiene-Befunde (`d31290b`, `36dd780`, Wave 3) inkl. offener Release-Entscheidungen |
| [Visual-, UX- und Konsistenz-Audit](visual-polish-audit-2026-12-31.md) | 31. Dezember 2026 | Icon-Integrität (0 fehlende SVGs + Test), Raum-Menü-Neuordnung mit Sub-Views (ohne Scrollbar), einheitliche CSP-sichere `<select>`s, Kontextmenü-, KI-Panel-, Settings- und Toast-Politur |
| [Schnell-Audit Kleinigkeiten und QoL](quick-audit-2027-01-01.md) | 1. Januar 2027 | Restfehler nach 0.18.1 (rohe fetch-Fehler, zeitabhängige Tests, leere catch-Blöcke, Lockfile) und QoL-Vorschläge |
