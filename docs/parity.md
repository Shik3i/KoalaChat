# Plattformparität und Abnahme

Diese Abnahmematrix enthält historische Teilnachweise und geplante Prüffälle. Den implementierten Desktop-Umfang führt der [Matrix-Funktionsstand](matrix-api.md).

Referenzversionen sind Element Web und das zugehörige Element Desktop v1.12.36, Element X Android v26.11.0 und Element Android Classic v1.6.50. Die Liste dient der Abnahmeplanung. Element-Funktionen werden im jeweiligen Referenzclient überprüft. [Element Web und Desktop](https://github.com/element-hq/element-web/releases/tag/v1.12.36) · [Element X Android](https://github.com/element-hq/element-x-android/releases/tag/v26.11.0) · [Element Android Classic](https://github.com/element-hq/element-android/releases/tag/v1.6.50)

Labornachweis vom 29. November 2026 mit KoalaChat Desktop `0.1.0`, Element Web `1.12.36` und Synapse `1.166.0`. Element nahm die Direktchat-Einladung an. KoalaChat nutzte ein HTTPS-Relay mit Testzertifikat. Anmeldung und authentifizierter Matrix-Mediendownload über dieses Relay bestanden.

| Funktion | KoalaChat → Element Web | Element Web → KoalaChat |
| --- | --- | --- |
| Verschlüsselter Text | Klartext angezeigt | Klartext angezeigt |
| Antwort | Zitat und Antworttext angezeigt | Zitat und Antworttext angezeigt |
| Bearbeiten | Neuer Text angezeigt | Neuer Text als bearbeitet angezeigt |
| Löschen | Ursprungstext entfernt | Ursprungstext entfernt |
| PNG | Verschlüsselte PNG-Vorschau mit Originalbreite angezeigt | Verschlüsseltes PNG im Anhangsdialog mit Originalbreite geöffnet |
| Lesebestätigung, SAS, QR, Recovery | Offen | Offen |

## Referenzfunktionen

| Referenz | Dokumentierter Ablauf | Matrix-Voraussetzung und KoalaChat-Abnahme |
| --- | --- | --- |
| Element Web | Geräte durch Verifikation oder Wiederherstellungsschlüssel bestätigen und verschlüsselten Verlauf wieder öffnen. | Cross-Signing, Secret Storage und Server-Raumschlüsselsicherung. Zwei KoalaChat-Sitzungen und ein frisches Profil bestehen die automatisierten Synapse-Tests. Die Element-Abnahme steht in der Tabelle oben. [Element-Dokumentation](https://docs.element.io/latest/element-support/device-verification/how-to-ensure-you-have-a-recovery-key/) · [Matrix Secret Storage](https://spec.matrix.org/latest/client-server-api/#secret-storage) |
| Discord | Threads je Kanal und Suchfilter je Absender, Datum, Kanal und Inhalt. | Matrix-Threads brauchen `m.thread`-Relationen und passende Timeline- und Receipt-Unterstützung. Die lokale verschlüsselte Suche benötigt einen Client-Index für den erfassten Verlauf. KoalaChat unterstützt Threads, lokalen Suchindex und Datums-/Absenderfilter inkl. Labortests (`test/rooms-threads-spaces.spec.ts`, `test/search-and-folders.spec.ts`). [Discord Threads](https://support.discord.com/hc/en-us/articles/4403205878423-Threads-FAQ) · [Discord-Suche](https://support.discord.com/hc/en-us/articles/115000468588-How-to-Use-Search-on-Discord) · [Matrix-Threads](https://spec.matrix.org/latest/client-server-api/#threading) |
| Telegram | Ordner, Pins, Archiv und Themen in großen Gruppen. Secret Chats sind gerätegebunden. | Matrix-Tags können Kontodaten für Raumorganisation speichern. Spaces modellieren Raumhierarchien. KoalaChat unterstützt Ordner, Pins, Archiv, Spaces und Favoriten inkl. Labortests (`test/rooms-threads-spaces.spec.ts`, `test/search-and-folders.spec.ts`). [Telegram-FAQ](https://telegram.org/faq) · [Matrix-Raumtags](https://spec.matrix.org/latest/client-server-api/#room-tagging) |
| WhatsApp | Eigene Texte bearbeiten und Chats manuell gelesen oder ungelesen markieren. | Matrix nutzt `m.replace`, `m.read`, `m.read.private` und `m.marked_unread`. KoalaChat prüft Bearbeiten und Markierungen mit Synapse. Die Element-Gegenprobe für Bearbeiten ist grün. [WhatsApp-Bearbeitung](https://faq.whatsapp.com/6614640168569481/?cms_platform=web) · [WhatsApp-Lesemarkierung](https://faq.whatsapp.com/4387000164859366/?cms_platform=web) · [Matrix-Receipts](https://spec.matrix.org/latest/client-server-api/#receipts) |
| Signal | Lesebestätigungen sind beidseitig optional. Sicherheitsnummern zeigen Identitätswechsel an. Secure Backups sichern Nachrichten und Medien nach eigener Freigabe. | Matrix bietet private und öffentliche Receipts und prüfbare Cross-Signing-Identitäten. Matrix-Sicherungen enthalten Raumschlüssel. Der Server liefert den verschlüsselten Verlauf und Medien aus. KoalaChat prüft Identitätswarnung, Receipt-Transport und Recovery mit lokalen Sitzungen. [Signal-Lesebestätigungen](https://support.signal.org/hc/en-us/articles/360007059812-Read-Receipts) · [Signal-Sicherheitsnummern](https://support.signal.org/hc/en-us/articles/360007060632-What-is-a-safety-number-and-why-do-I-see-that-it-changed) · [Signal Secure Backups](https://support.signal.org/hc/en-us/articles/9708267671322-Signal-Secure-Backups) · [Matrix-Schlüsselbackup](https://spec.matrix.org/latest/client-server-api/#server-side-key-backups) |

Desktop zuerst, danach Web und Android. Alle drei Plattformen übernehmen die gemeinsamen Matrix-Abläufe. Die Plattformfreigaben erfordern separate Ausführung der zutreffenden Tests.

| Funktion | Plattform | Einordnung und benötigte Dienste | Abnahme und Stand |
| --- | --- | --- | --- |
| Anmeldung, Session, Sync | Alle | Matrix, Synapse. Browser- und Android-Session mit jeweiligem Plattformschutz | Automatisiert mit Desktop-Passwortlogin, zwei Alice-Profilen, Bob, MAS/OIDC-PKCE (`test/oauth-mas.spec.ts`), Discovery (`test/discovery-addresses.spec.ts`) und Kontowechsel (`test/multi-account-and-extensions.spec.ts`). |
| Verschlüsselte DMs, Gruppen und Einladungen | Alle | Matrix, Synapse | Automatisierter Direkt- und Gruppenchat. Charlie wird nach Bobs Beitritt eingeladen, tauscht verschlüsselte Nachrichten aus, verlässt den Raum und lehnt eine weitere Einladung ab. Raumrollen und Verwaltung offen. |
| Gerätevertrauen, Cross-Signing, Schlüsselsicherung | Alle | Matrix-Schlüsselbackup und Secret Storage | Manuell mit Element. Neues Gerät verifizieren, Backup wiederherstellen, alte Texte und Bilder lesen, neue in beide Richtungen austauschen. Offen. |
| Timeline und Konversationen | Alle | Matrix. Räume, Spaces, Threads, Antworten, Bearbeitung, Reaktionen, Erwähnung, Lesestatus, Moderation, Pins | Automatisiert für ältere verschlüsselte Nachrichten, Antworten, Bearbeiten und Entfernen eigener Nachrichten, öffentliche und private Lesebestätigung, geräteübergreifende Ungelesen-Markierung und Wiederherstellung der Leseposition beim Nachladen. Restliche Aktionen und Element-Gegenstelle offen. |
| Markdown und Wiederholung | Alle | Matrix-Format und Transaktionen | Automatisiert mit langer formatierter Nachricht, verlorener Antwort, Neustart, gleicher Transaktion und einem sichtbaren Event. |
| Textdatei für Übergröße | Alle | Matrix verschlüsselte Medien | Automatisiert mit Unicode, eingerücktem Code, Begleittext, Uploadfehler, persistentem Entwurf und bytegenauem Empfang. |
| Mehrere Anhänge, Vorschaubilder, Medienbrowser | Alle | Matrix verschlüsselte Medien | Automatisiert mit zwei Bildern und Binärdatei. Bei Fehler des ersten Vorschau-Uploads laufen die anderen Dateien weiter. Nach Neustart wird nur der fehlgeschlagene Upload wiederholt. Bei Vorschau-Downloadfehler bleibt das Original erreichbar. Original und Vorschau sind auf verschlüsselten Transport geprüft. Medienbrowser und Element-Gegenstelle offen. |
| Fehlender Raumzustand und Krypto-Fehler | Alle | Matrix, lokale Fehler-Injektion | Unbekannter Raumalgorithmus lässt den Entwurf lokal. Erzwungener Medienverschlüsselungsfehler blockiert den Uploader. Veränderte Vorschau scheitert an der Integritätsprüfung. Der Sendeschutz blockiert unverschlüsselte und ungültige Megolm-Events. Erzwungene SDK-Nachrichtenverschlüsselungsfehler lassen den lokalen Nachrichteneintrag beim Start und Retry unverändert. Fehlende Raumschlüssel öffnen die lokal getestete Wiederherstellung. |
| Offline-Cache, verschlüsselte Suche und Historie | Alle | Lokaler Store, Matrix-Paginierung | Automatisierter Offline-Start mit Raumhistorie (`TimelineCache` bis 100 Nachrichten/Raum innerhalb 4 MiB Budget, Deduplizierung über `mergeTimelineMessages`, Bereinigung beschädigter Einträge), Entwurf, wartender Datei, blockierter Übertragung und anschließendem Live-Sync. Verschlüsselter, profilgebundener Offline-Mediencache im Tresor (`media-cache`, SHA-256-Integritätsprüfung, Limit 128 Einträge / 64 MiB je Profil, max. 10 MiB je Einzeldatei, automatische Bereinigung bei Cache-Löschung und Profilentfernung). Tests: `test/offline-history-media.spec.ts`, `test/media-cache.spec.ts`. Vollständige verschlüsselte Historie und manuelle Offline-Gegenprobe mit Element offen. |
| Benachrichtigungen, Töne und Ruhezeiten | Alle | Matrix-Pushregeln, Betriebssystem und Browser. Android braucht einen ausgewählten Push-Dienst | Konto-, Raum- und Push-Regeln, per-Kontakt-Töne, Sperrbildschirm, Ruhezeit und Vorschauen im Labor getestet (`test/push-rules.spec.ts`, `test/notifications-and-tray.spec.ts`, `test/bot-filter-and-sounds.spec.ts`). |
| Theme-, Layout- und Tonprofile | Alle | KoalaChat-Profile, plattformspezifische Fähigkeiten | Desktop-Editor für Farbschema, Akzent, Dichte, Schrift, Blasen und Verlaufbreite. Vorschau, Rücksetzen sowie validierter JSON-Import und Export. Fokuswiederherstellung in `confirmAction` und `command-palette`, Pfeiltasten-/Home-/End-Navigation in der Raumliste, sichtbarer Fokusring im Composer und Sidebar-Resize-Handle sowie `aria-label` auf Icon-Bedienelementen (`test/accessibility-keyboard.spec.ts`). Eigenständige Layout- und Tonprofile sowie manuelle Screenreader-Abnahme (NVDA/JAWS/VoiceOver) offen. |
| Anrufe | Alle | Element Call und interoperables MatrixRTC-Backend | Manuell mit Element. DM- und Gruppenanruf, Klingeln, Audio und Video prüfen. Offen. |
| Föderation | Alle | Zwei unabhängige Synapse-Instanzen mit Föderation | Raumbeitritt über Servergrenze, Text und verschlüsselte Medien prüfen. Offen. |
| Widgets, Bridges und Integrationen | Desktop, Web, relevant auf Android | Herstellerspezifische Funktionen und Zusatzdienste | Unterstützte Integrationen auswählen. Berechtigung, Einbettung und Gegenstelle einzeln prüfen. Offen. |
| Fenster, Tastenkürzel, Dateidialoge und Updates | Desktop | Electron und Betriebssystem | Pro unterstütztem Zielsystem Build, Start, Fensterzustand, Dateizugriffe und Update prüfen. Windows x64 und macOS arm64 erscheinen als Vorab-Releases auf GitHub; der macOS-Build läuft automatisiert auf Apple-Silicon-Runnern inkl. Smoke-Test, die interaktive Abnahme auf einem physischen Mac steht noch aus ([Stand](macos.md)). |
| Browser-Tabs, sicherer Kontext, CORS und Reload | Web | Browser und Homeserver. OIDC-Redirects erfordern MAS/OIDC | Eigenständiges Docker-Image, Tests ohne Electron und Mehrtab-Schreibschutz. Nach Desktop-Freigabe. |
| Classic-Workflows und Android-Plattform | Android | Versionsabhängige Element-Funktionen, Android-OS, Push | Threads, Räume mit niedriger Priorität, Nachrichtenbearbeitung, Gerätestatus, Umgang mit Mediendateien, Share-Sheet, Benachrichtigungskanäle und Hintergrund-Sync zwischen Referenzen vergleichen. Auf echten Geräten testen. Nach Web-Freigabe. |
| Externe Abnahme | Desktop, danach Web und Android | `matrix.org`, dedizierte externe Konten, MAS/OIDC | Erkennung, Anmeldung, Sync, Gerätewechsel, Recovery und interoperable E2EE. Offen. |

## Web und Desktop (Stand 0.7.0)

Gleicher Renderer, unterschiedliche Plattformschicht: Desktop nutzt die Preload-Bridge ([desktop/preload.cts](../desktop/preload.cts)), Web die Browser-Schicht ([src/web-platform.ts](../src/web-platform.ts)). Was dort fehlt, blendet die Oberfläche aus. Grundlage für [#23](https://github.com/Shik3i/KoalaChat/issues/23) und [#14](https://github.com/Shik3i/KoalaChat/issues/14).

| Bereich | Desktop | Web | Stand Web |
| --- | --- | --- | --- |
| Anmeldung | Passwort, SSO, OAuth/MAS, Registrierung, Sitzung erneuern und widerrufen | Nur Passwort | SSO und MAS brauchen Redirect-Ablauf im Browser. Offen. |
| Sitzungsdaten | Tresor im Hauptprozess, optional mit Profilschutz | IndexedDB, verschlüsselt, Mehrtab-Schreibschutz | Automatisiert ([web-and-release](../test/web-and-release.spec.ts)). Passphrase für den Browser offen. |
| Mehrere Konten | Ja | Ja | Wie Desktop. |
| Verschlüsselte Chats, Anhänge bis 25 MiB | Ja | Ja | Gemeinsamer Renderer-Code. |
| Anhänge über 25 MiB | Direkt in Datei, gestreamt und geprüft (E-02) | Nein | Bräuchte File System Access oder einen Stream-Download im Service Worker. Offen. |
| Anrufe (MatrixRTC, LiveKit) | Ja, mit Prüfung fremder Call-Hosts | Nein | Token-Tausch läuft im Hauptprozess. Offen. |
| Benachrichtigungen | System, Ton, Badge, Schnellantwort, Bestätigungs-Overlay (F-37) | Browser-Benachrichtigung, Ton, Bestätigungs-Overlay | Web-Push über Gateway offen. Der Service Worker zeigt nur „Neue Nachricht“ ohne Inhalt. |
| KI, Whisper, OCR | Ja | Nein | Laufen im Hauptprozess bzw. als signierte Erweiterungen. Bewusst nur Desktop. |
| Updates | Signiertes Update-Manifest | Neuer Build über den Server, Service Worker aktualisiert die Shell | Offline-Shell automatisiert ([pwa](../test/pwa.spec.ts)). |
| Installation (PWA) | Installer | Manifest, Offline-Shell, Install-Prompt | Registrierung, Cache-Inhalt und Offline-Start automatisiert. Installation in Chrome, Edge und Safari am echten Browser offen. |
| Globale Tastenkürzel, Tray, Zoom | Ja | Nein | Plattformfunktion. |

Offen bleibt die Entscheidung über einen eigenen Web-Release-Zyklus und ein Container-Image als offizielles Artefakt. Das ist eine Entscheidung der Maintainer, keine technische Lücke.

Der Classic-Vergleich übernimmt keine pauschalen Annahmen über Funktionslücken in neueren Element-X-Versionen. Offene Vergleichsfälle werden gegen die gepinnten Referenzversionen manuell reproduziert. [Element-X-Funktionsstatus](https://github.com/element-hq/element-meta/issues/1915)

Für Desktop-Leistungsbudgets fehlen Basismessungen. Das geplante reproduzierbare Konto misst Kaltstart bis zum nutzbaren Raum, Raumwechsel, Scrollen in langer verschlüsselter Historie, Speicherverbrauch und große Medien. Messgerät, Event-Anzahl, Raumanzahl und kalter oder warmer Cache werden pro Lauf protokolliert.
