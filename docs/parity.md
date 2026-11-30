# Plattformparität und Abnahme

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

Desktop zuerst, danach Web und Android. Alle drei Plattformen übernehmen die gemeinsamen Matrix-Abläufe. Die Plattformfreigaben erfordern separate Ausführung der zutreffenden Tests.

| Funktion | Plattform | Einordnung und benötigte Dienste | Abnahme und Stand |
| --- | --- | --- | --- |
| Anmeldung, Session, Sync | Alle | Matrix, Synapse. Browser- und Android-Session mit jeweiligem Plattformschutz | Automatisiert mit Desktop-Passwortlogin, zwei Alice-Profilen und Bob. MAS/OIDC, Erkennung und Kontowechsel offen. |
| Verschlüsselte DMs, Gruppen und Einladungen | Alle | Matrix, Synapse | Automatisierter Direkt- und Gruppenchat. Charlie wird nach Bobs Beitritt eingeladen, tauscht verschlüsselte Nachrichten aus, verlässt den Raum und lehnt eine weitere Einladung ab. Raumrollen und Verwaltung offen. |
| Gerätevertrauen, Cross-Signing, Schlüsselsicherung | Alle | Matrix-Schlüsselbackup und Secret Storage | Manuell mit Element. Neues Gerät verifizieren, Backup wiederherstellen, alte Texte und Bilder lesen, neue in beide Richtungen austauschen. Offen. |
| Timeline und Konversationen | Alle | Matrix. Räume, Spaces, Threads, Antworten, Bearbeitung, Reaktionen, Erwähnung, Lesestatus, Moderation, Pins | Automatisiert für ältere verschlüsselte Nachrichten, Antworten, Bearbeiten und Entfernen eigener Nachrichten, öffentliche und private Lesebestätigung, geräteübergreifende Ungelesen-Markierung und Wiederherstellung der Leseposition beim Nachladen. Restliche Aktionen und Element-Gegenstelle offen. |
| Markdown und Wiederholung | Alle | Matrix-Format und Transaktionen | Automatisiert mit langer formatierter Nachricht, verlorener Antwort, Neustart, gleicher Transaktion und einem sichtbaren Event. |
| Textdatei für Übergröße | Alle | Matrix verschlüsselte Medien | Automatisiert mit Unicode, eingerücktem Code, Begleittext, Uploadfehler, persistentem Entwurf und bytegenauem Empfang. |
| Mehrere Anhänge, Vorschaubilder, Medienbrowser | Alle | Matrix verschlüsselte Medien | Automatisiert mit zwei Bildern und Binärdatei. Bei Fehler des ersten Vorschau-Uploads laufen die anderen Dateien weiter. Nach Neustart wird nur der fehlgeschlagene Upload wiederholt. Bei Vorschau-Downloadfehler bleibt das Original erreichbar. Original und Vorschau sind auf verschlüsselten Transport geprüft. Medienbrowser und Element-Gegenstelle offen. |
| Fehlender Raumzustand und Krypto-Fehler | Alle | Matrix, lokale Fehler-Injektion | Unbekannter Raumalgorithmus lässt den Entwurf lokal. Erzwungener Medienverschlüsselungsfehler blockiert den Uploader. Veränderte Vorschau scheitert an der Integritätsprüfung. Der Sendeschutz blockiert unverschlüsselte und ungültige Megolm-Events. Erzwungene SDK-Nachrichtenverschlüsselungsfehler lassen den lokalen Nachrichteneintrag beim Start und Retry unverändert. Fehlende Raumschlüssel öffnen die lokal getestete Wiederherstellung. |
| Offline-Cache, verschlüsselte Suche und Historie | Alle | Lokaler Store, Matrix-Paginierung | Automatisierter Offline-Start mit Raumhistorie, Entwurf, wartender Datei, blockierter Übertragung und anschließendem Live-Sync. Lokale Suche mit Sprung zum gespeicherten Treffer und Suche nach neuen Nachrichten nach der Wiederverbindung geprüft. Vollständige verschlüsselte Historie und Offline-Medienabruf offen. |
| Benachrichtigungen, Töne und Ruhezeiten | Alle | Matrix-Pushregeln, Betriebssystem und Browser. Android braucht einen ausgewählten Push-Dienst | Konto- und Raumregeln, Sperrbildschirm, Ruhezeit und Vorschauen prüfen. Offen. |
| Theme-, Layout- und Tonprofile | Alle | KoalaChat-Profile, plattformspezifische Fähigkeiten | Desktop-Editor für Farbschema, Akzent, Dichte, Schrift, Blasen und Verlaufbreite. Vorschau, Rücksetzen sowie validierter JSON-Import und Export. Eigenständige Layout- und Tonprofile, Belegung von Tastenkürzeln und vollständige Barrierefreiheitsprüfung offen. |
| Anrufe | Alle | Element Call und interoperables MatrixRTC-Backend | Manuell mit Element. DM- und Gruppenanruf, Klingeln, Audio und Video prüfen. Offen. |
| Föderation | Alle | Zwei unabhängige Synapse-Instanzen mit Föderation | Raumbeitritt über Servergrenze, Text und verschlüsselte Medien prüfen. Offen. |
| Widgets, Bridges und Integrationen | Desktop, Web, relevant auf Android | Herstellerspezifische Funktionen und Zusatzdienste | Unterstützte Integrationen auswählen. Berechtigung, Einbettung und Gegenstelle einzeln prüfen. Offen. |
| Fenster, Tastenkürzel, Dateidialoge und Updates | Desktop | Electron und Betriebssystem | Pro unterstütztem Zielsystem Build, Start, Fensterzustand, Dateizugriffe und Update prüfen. Erster Test auf Windows, Zielsysteme für Release offen. |
| Browser-Tabs, sicherer Kontext, CORS und Reload | Web | Browser und Homeserver. OIDC-Redirects erfordern MAS/OIDC | Eigenständiges Docker-Image, Tests ohne Electron und Mehrtab-Schreibschutz. Nach Desktop-Freigabe. |
| Classic-Workflows und Android-Plattform | Android | Versionsabhängige Element-Funktionen, Android-OS, Push | Threads, Räume mit niedriger Priorität, Nachrichtenbearbeitung, Gerätestatus, Umgang mit Mediendateien, Share-Sheet, Benachrichtigungskanäle und Hintergrund-Sync zwischen Referenzen vergleichen. Auf echten Geräten testen. Nach Web-Freigabe. |
| Externe Abnahme | Desktop, danach Web und Android | `matrix.org`, dedizierte externe Konten, MAS/OIDC | Erkennung, Anmeldung, Sync, Gerätewechsel, Recovery und interoperable E2EE. Offen. |

Der Classic-Vergleich übernimmt keine pauschalen Annahmen über Funktionslücken in neueren Element-X-Versionen. Offene Vergleichsfälle werden gegen die gepinnten Referenzversionen manuell reproduziert. [Element-X-Funktionsstatus](https://github.com/element-hq/element-meta/issues/1915)

Für Desktop-Leistungsbudgets fehlen Basismessungen. Das geplante reproduzierbare Konto misst Kaltstart bis zum nutzbaren Raum, Raumwechsel, Scrollen in langer verschlüsselter Historie, Speicherverbrauch und große Medien. Messgerät, Event-Anzahl, Raumanzahl und kalter oder warmer Cache werden pro Lauf protokolliert.
