# Feature-Roadmap & Entscheidungen (29. Dezember 2026)

Grundlage: Vergleichsaudit von KoalaChat `0.14.2` gegen 29 Messenger-, Voice- und Matrix-Clients sowie anschließende Kosten-Nutzen-Bewertung.

---

## 1. Bewusst verworfene / zurückgestellte Punkte

Diese Features werden **nicht** umgesetzt (siehe Begründung):

| Ref | Feature | Grund |
| :--- | :--- | :--- |
| **#1 / Q9** | Natives DX11/12- & Vulkan-In-Game-Overlay (Ebene 2) | **Explizit verworfen (29.12.2026):** Hohes Anti-Cheat-Bannrisiko (Vanguard, EAC, BattlEye), AV-Fehlalarme, Treiber-Crashes und hohe Wartungslast. Siehe auch [`desktop/native/overlay/README.md`](../desktop/native/overlay/README.md). Stattdessen wird Ebene 1 (ohne Injektion) ausgebaut. |
| **#13 / Q3** | Stereo-Mikrofonmodus (`callStereoMode`) | Vom Nutzer ausdrücklich ausgeschlossen („braucht erstmal keiner“). |
| **#11** | Whisper Lists (TeamSpeak-Stil) | Zu komplex in MatrixRTC/LiveKit-Topologien für sehr kleine Nische. |
| **#12** | 3D Positional Audio | Hoher Bauaufwand inkl. Spiel-Schnittstellen, minimale Nachfrage. |
| **#14 (Teil)** | Systemweites Fremd-App-Echo-Cancelling | In Electron plattformübergreifend extrem fehleranfällig (nur Hotplug wird umgesetzt). |
| **#16** | Highlights / Clips aus Bildschirmfreigaben | Hoher RAM-/Disk-Verbrauch; OBS/ShadowPlay/Steam sind dafür deutlich besser. |
| **#20 (Teil)** | Live-Annotationen / Zeichnen auf Screen-Share | Hoher Aufwand für seltene Nutzung (Audio + Presets + Thumbnails werden umgesetzt). |
| **#22** | Eingebautes natives Watch Together | `party.koalastuff.net` existiert bereits; Duplikat ohne Mehrwert. |
| **#44** | Duress- / Panik-PIN | Vermittelt falsche Sicherheit (Server-/Zweitgeräte-Kopien bleiben erhalten) + Selbst-Aussperrungsrisiko. |
| **#45** | View-Once-Medien | Kein Matrix-Standard; andere Clients zeigen die Datei dauerhaft an. |
| **#57** | Game Activity / Rich Presence (Prozess-Scanning) | Widerspricht dem Privacy-Leitbild trotz Opt-in. |
| **#67** | Eigener GIF-Proxy ohne API-Key | Laufende Hosting-, Traffic- und Datenschutz-Verantwortung. Bestehender Opt-in-Key-Weg bleibt. |
| **#77** | Nachrichten-Effekte / Super-Reactions (Konfetti) | Bloat; KoalaChat besitzt bereits 10 konfigurierbare Animationskategorien. |
| **#79** | Live-Standortfreigabe (`MSC3488`) | Auf Desktop kaum sinnvoll; erst bei echtem Mobile-Client neu prüfen. |
| **#80** | Voice Broadcasts (`MSC3459`) | Selten genutzt, hoher Pflegeaufwand. |
| **#96 (Teil)** | Vim-Navigationsmodus | Überproportionierter Wartungsaufwand (normale zusätzliche Shortcuts werden umgesetzt). |
| **#106** | Forum- / Topic-Kanäle | Kein etablierter Matrix-Standard (Interop-Bruch). |
| **#107** | Matrix-Widgets (Sandbox-Iframe) | Erhöhte CSP-/PostMessage-/Tracking-Angriffsfläche. |
| **#110 / Q10** | Drittanbieter-Plugin-SDK (Sandbox) | Zu sicherheitskritisch vor `1.0` und stabilem Vertrag. |

---

## 2. Phasenplan der umzusetzenden Features

### Phase 1 — Voice-, Overlay- & Datenschutz-Quick-Wins (`S`)
Sofort umsetzbar, überwiegend bestehende Backends/Preferences verdrahten:
1. **Q4 / #4:** Remote `muted`-Status im Overlay korrekt aus LiveKit/MatrixRTC-Tracks durchreichen (kein eigenes `deafened`-Drahtprotokoll).
2. **Q1 / #6:** Pro-Nutzer-Lautstärke (0–300 %) & lokales Stummschalten über bestehendes `setCallUserMix()` + Kontext-Slider im Anruf.
3. **Q2 / #7:** Mikrofon-Eingangsverstärkung (`callInputGain`) UI + `GainNode` in der Mikrofon-Kette.
4. **Q6 / #97:** Spellcheck-Sprachauswahl-UI (Mehrfachauswahl) über bestehendes `platform:spellcheck-languages`-Backend.
5. **Q5 / #85:** Pro-Raum-Wallpaper-UI für das bereits vorhandene `room-<hash>`-Asset-Backend.
6. **#42:** Anti-Screenshot-Schalter (`win.setContentProtection`) + Unschärfe bei Fokusverlust.
7. **#46:** EXIF-/GPS-Metadaten-Entfernung vor dem Bildupload (`stripMediaMetadata`, Standard an).
8. **#52:** Force-TURN / Relay-only-Schalter (`iceTransportPolicy: "relay"`) für 1:1-P2P-Calls.
9. **#51:** 3-stufige Benachrichtigungs-Vorschau (`Name + Inhalt` / `Nur Name` / `Neutral`).
10. **#48:** Erweiterte Link-Sicherheit (Punycode-, IP- und Anzeige-Text-Warnung).
11. **#54:** Entwicklermodus (Copy Event-/Room-/User-ID, Roh-JSON anzeigen).

### Phase 2 — Alltags-Komfort, A11y & OS-Feinschliff (`S`)
1. **#23:** Autostart-Statusdiagnose (echter OS-Status + Reparatur-Hinweis) & Portable-Erklärung.
2. **#35:** Echter Portable-Datenmodus (`data/` oder `portable.flag` neben `.exe`).
3. **#37:** Taskbar-/Dock-Feinjustierung (`flashFrame`, Stummgeschaltete nicht zählen, nur Erwähnungen zählen).
4. **#113:** Energiespar-Feintuning (Animationen / Desktop-Pet / Vorschauen im Akkubetrieb pausieren).
5. **#116:** Lokaler Opt-in Crash-/Freeze-Bericht (Long-Task- & Crash-Protokoll lokal in Diagnose).
6. **#86 / #89 / #90 / #91:** Sättigungs-Slider, getrennte Autoplay-Regeln (GIF/Video), `Atkinson Hyperlegible` & `OpenDyslexic`, Fokus-Ring-/Kontrast-Boost.
7. **#59 / #61 / #63 / #65 / #74:** Lokale Kontakt-Notizen & Spitznamen, Profil-QR-Code (`matrix.to`), Lesestatus getrennt für DMs vs. Gruppen, anpassbare Top-5-Reaktionen & vollständige Lesebestätigungs-Liste.
8. **#71 / #73 / #76 / #81 / #104 / #119:** Vor-/Zurück-Chat-Navigation (`Alt+←/→`), zentrale Entwürfe-Übersicht, Spoiler-Unschärfe für Bilder/Videos, Slash-Command-Argument-Hints, Raum-Avatar-Upload UI, optionale Onboarding-Checkliste.
9. **#19:** Kamera-Spiegelung & Auflösungs-/FPS-Wahl (+ kompakte Vorschau vor Beitritt).
10. **#53:** Login-/Geräte-Sicherheitsalarme bei neu beigetretenem eigenem Gerät.

### Phase 3 — High-Impact Voice, Call & Whisper (`M–L`)
1. **Q8 / #20:** Systemaudio bei Bildschirmfreigabe in 1:1- & Mesh-Calls + Auflösungs-/FPS-/Bitrate-Presets + Live-Fenster-Thumbnails im Picker.
2. **#14 (Teil):** Automatische Audio-Geräte-Hotplug-Umschaltung mit Toast.
3. **#83:** Ein-Klick-Whisper-Transkription direkt unter eingehenden Sprachnachrichten.
4. **#68:** Live-Diktat (Whisper direkt in den Composer).
5. **#17:** Flüchtige Live-Untertitel (CC) im Call ohne Dateispeicherung (mit klarem Teilnehmer-Hinweis).
6. **Q7 / #5:** Globales Hold-to-Talk (PTT) inkl. Mouse4/5 & Push-to-Mute (ohne Fokus-Zwang).
7. **#8:** Lokale KI-Rauschunterdrückung (RNNoise als WASM-`AudioWorklet`, Stufen `Aus/Niedrig/Mittel/Hoch`).
8. **#2 / #3:** Interaktives **Ebene-1**-Overlay (Mute/Deafen/Annahme-Widgets, Chat-/Toast-Ticker, Interaktions-Hotkey) + automatische Spiel-/Vollbild-Erkennung (ohne DLL-Injektion!).
9. **#31:** Bild-im-Bild (PiP) Mini-Anruffenster beim App-/Raumwechsel.
10. **#39:** Streamer-Modus (OBS/XSplit-Erkennung + IDs/URLs/Toasts aus).

### Phase 4 — Produktivität, Privacy & OS-Pro-Features (`M–L`)
1. **#27 / #38:** Inline-Antwort + „Als gelesen“ + Snooze (`15 min`/`1 h`/`Stumm`) im Desktop-Toast.
2. **#28:** OS-Nicht-stören-Sync (Windows Focus Assist / macOS Focus / Linux DND).
3. **#40:** HTTP-/HTTPS-/SOCKS5-/Tor-Proxy-UI (`session.setProxy`) inkl. Kill-Switch.
4. **#43:** Biometrische Entsperrung (Windows Hello / macOS Touch ID) ergänzend zur App-PIN.
5. **#47:** Element-kompatibler E2EE-Raumschlüssel-Export/-Import (`.txt` + Passphrase).
6. **#69 / #70:** Nachrichten-Erinnerungen / Chat-Snooze & „Geplante Nachrichten“-Übersicht mit Überfällig-Hinweis.
7. **#64:** Erweiterter Aktivitäts-Feed (Reaktionen, Einladungen, Rollenänderungen).
8. **#84:** Einstellungs-Sync (`m.account_data`) mit strikter Allowlist (ohne `PIN`, Geräte, `disableGpu`, Pfade, `customCss`!).
9. **#93:** Screenreader-Ausführlichkeit & Live-Region-Steuerung (inkl. manueller Abnahme-Checkliste).
10. **#111 / #115:** RAM-/Speicher-Monitor mit einstellbaren Cache-Limits & verschlüsseltes Profil-Komplett-Backup/-Restore.

### Phase 5 — Matrix-Administration, Medien & Plattform-Ausbau (`L`)
1. **#66:** Custom Emojis & Sticker-Packs (`MSC2545`).
2. **#100 / #101 / #103 / #105:** Room Knocking (`MSC2403`), Room-Alias-Editor & Verzeichnis, vollständiger Power-Level-Editor, Space-Verwaltungs-UI.
3. **#109:** Vollständiger Chat-Export (JSON/HTML/TXT/Medien-ZIP) & Import.
4. **#36:** Windows Code-Signing/ARM64 & macOS Notarization/Universal.
5. **#117:** Laufende Web-Client-Parität gemäß [`parity.md`](parity.md).

### Phase 6 — Zurückgestellte „Später“-Optionen (nach Bedarf)
- **#9** Call-internes Audio-Ducking, **#10** Priority Speaker, **#15** Soundboard, **#18** Hintergrund-Blur (WASM-Erweiterung), **#21** Dauerhafte Voice-Channels/Huddles, **#24** macOS Menu-Bar-Extra, **#25** Mica/Vibrancy, **#26** Native Titlebar, **#29** Boss Key, **#30** Pop-out-Chats/Split View, **#32/#33** Linux-Updater/AppImage/Wayland-Portal, **#34** Grafik-Backend-Dropdown, **#41** mTLS/CA-Zertifikate, **#49** Verschlüsselung nachträglich aktivieren, **#50** Locked Chats, **#55/#56/#58/#60/#62** Präsenz/Custom Status/Bio/Pro-Raum-Profil/RSVP, **#72/#75/#78/#82** Datums-Sprung/Umfrage-Optionen/`<details>`/Auto-Übersetzung, **#87/#88/#92/#94/#95/#96 (weitere Shortcuts)/#98** App-Icon/Emoji-Stil/TTS/RTL/Sprachen/Theme-Editor, **#99** Sliding Sync (`MSC4186`), **#102/#108** Room Version Upgrade/Bridge-Assistent, **#112/#114** Bandbreiten-Modus/Beta-Kanal, **#118** Android (erst nach Web-Freigabe).

---

## 3. Umsetzungsprinzipien
- **Richtlinie für große optionale Pakete:** Schriftenpakete (`Atkinson Hyperlegible` — SIL OFL-1.1, `OpenDyslexic` — permissive Lizenz), KI-/Rauschunterdrückungs-Modelle (RNNoise/DeepFilterNet), Emoji-Stile und lokale Übersetzungsmodelle werden nicht fest ins Haupt-Bundle gelegt, sondern als **opt-in, getrennt ladbare, SHA-256-geprüfte Erweiterungen** mit beiliegendem Lizenztext umgesetzt (verankert in `AGENTS.md` und `extensions/README.md`).
- Jede Phase wird abgeschlossen mit: `git diff --check`, `npm run typecheck`, `npm run build` und gezielten Playwright-Tests in `test/` (plus manueller Abnahme-Liste für Hardware-/OS-Funktionen).
- Keine Änderungen an Matrix-Drahtformat, Krypto-Store oder Profilgrenzen ohne explizite Prüfung und Migration.
- `deviceOnly`-Einstellungen (`PIN`, `customCss`, lokale Pfade, Audio-Geräte, `disableGpu`) bleiben **immer** vom Sync ausgeschlossen.
