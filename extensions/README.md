# KoalaChat-Erweiterungen

Zwei Arten: **native Erweiterungen** mit eigener Laufzeit (Whisper, OCR – dieser Ordner, signierter Katalog) und **mitgelieferte Renderer-Erweiterungen** ohne fremden Code, die unter Einstellungen → Erweiterungen schaltbar sind. Vorlage und Regeln für Letztere: [QR-Codes – Beispielerweiterung](../src/extensions/qr-code/README.md).

## Richtlinie für große optionale Pakete

Große optionale Dateien und Pakete (z. B. KI-/Audio-Modelle wie Whisper oder RNNoise/DeepFilterNet, optionale Schriftpakete wie Atkinson Hyperlegible / OpenDyslexic, alternative Emoji-Stile oder lokale Übersetzungsmodelle) werden **nicht** fest in die Basis-App eingebündelt. Sie werden als **opt-in Erweiterung** getrennt heruntergeladen, lokal aktiviert, mit erwarteter Dateigröße und SHA-256 geprüft und inkl. der jeweiligen Lizenz-/Copyright-Dateien (z. B. OFL-1.1, OpenDyslexic License, Apache-2.0) ausgeliefert.

## Whisper

Die Desktop-App enthält den KoalaChat-Adapter und den freigegebenen Katalog. Sie bezieht keine Engine- oder Modelldateien aus dem KoalaChat-Repository.

- Windows-x64-CPU-Engine v1.9.5 aus dem offiziellen [whisper.cpp-Build b5454](https://github.com/ggml-org/whisper.cpp/releases/tag/b5454), inklusive der Korrektur im Modellparser.
- macOS-arm64-Engine (`whisper-cli-darwin-arm64.tar.gz` aus den KoalaChat-Releases) für Apple Silicon, gebaut über `scripts/build-whisper-macos.sh`.
- Mehrsprachiges Modell `ggml-base-q5_1.bin` aus der [festgelegten Upstream-Revision](https://huggingface.co/ggerganov/whisper.cpp/blob/f281eb45af861ab5e5297d23694b7d46e090c02c/ggml-base-q5_1.bin).

Der Installer prüft Archivgröße und SHA-256 vor dem Entpacken, entpackt nur die benötigten Dateien und prüft jede Datei erneut. Das Modell wird separat geprüft. Bei einer Reparatur oder einem Update wird ein vorhandenes Modell mit demselben SHA-256 wiederverwendet. Whisper bleibt standardmäßig deaktiviert und verarbeitet Audio nach Aktivierung lokal über stdin.

Der eigene Windows-Launcher startet die geprüfte Engine in einem AppContainer ohne Netzwerkfähigkeiten (`BELOW_NORMAL_PRIORITY_CLASS`, begrenzte Thread-Anzahl, gecachte Hash-/ACL-Prüfung). Innerhalb des KoalaChat-Profils erhält der Container nur für das Whisper-Paket Leserechte. Der Launcher begrenzt das Jobobjekt auf einen Prozess mit Speicherlimit und gibt nur Standard-Eingabe, -Ausgabe und -Fehlerausgabe weiter. Bei Abbruch schließt das Jobobjekt den laufenden Prozess. Die CI-Probe prüft, dass ein privater Testpfad und ein laufender Loopback-TCP-Dienst für den Worker unerreichbar sind. Unter macOS startet die Engine im `sandbox-exec`-Profil ohne Netzwerkzugriff.

## Signierte Paketfreigaben

Der mitgelieferte Katalog ist die Offline-Grundversorgung. Ein Produktionsbuild mit `KOALA_EXTENSION_PUBLIC_KEY_FILE` enthält den öffentlichen Ed25519-Schlüssel und bietet in den Einstellungen „Nach Erweiterungsupdates suchen“ an.

1. Offizielle Quellen und Prüfsummen in `extensions/catalog.json` aktualisieren. Jede geänderte Erweiterung bekommt eine höhere Paketversion.
2. `npm run build` und auf Windows x64 `npm run test:extensions -- --defender` ausführen. Der Test lädt die freigegebenen Originaldateien, prüft sie und testet die Ablehnung beschädigter Downloads und signierter Kataloge mit unzulässigen Quellen. Defender scannt die geprüften Dateien, danach werden ihre Hashes erneut verglichen.
3. Mit `node scripts/sign-extension-catalog.mjs <Revision> <Ablauf-ISO-8601> <privater-Schlüssel> extensions/extension-catalog.json` offline signieren. Die Revision steigt mit jeder Freigabe. Der private Schlüssel bleibt außerhalb des Repositorys.
4. Nur den signierten Katalog im offiziellen KoalaChat-Repository unter `main/extensions/extension-catalog.json` veröffentlichen. Die Clients beziehen Engines und Modelle weiterhin direkt vom jeweiligen Upstream.

Beim Update prüft der Client die Signatur, Ablaufzeit, Revision, Versionen und erlaubten Quellen. Bereits installierte Erweiterungen werden vor dem Umschalten in ihrem neuen Versionsordner geprüft. Bei einem Fehler bleibt die vorherige Freigabe aktiv. Eine abgelaufene bereits installierte Freigabe bleibt offline nutzbar.

`node scripts/prepare-whisper-extension.mjs <Release-Verzeichnis> <Modelldatei>` prüft bereits lokal vorhandene Originaldateien und erstellt ein lokales Paket für Entwicklungstests.

## OCR

OCR ist pro Profil standardmäßig deaktiviert. „Installieren“ lädt `deu.traineddata` und `eng.traineddata` direkt aus [Tesseract tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast/tree/87416418657359cb625c412a48b6e1d6d41c29bd) (Apache-2.0). Die erwartete Dateigröße und SHA-256 stehen im Katalog. Verifizierte Sprachmodelle werden über das lokale Electron-Protokoll bereitgestellt.

Der Desktop-Build verwendet den in [ocr-runtime](ocr-runtime/) enthaltenen WebAssembly-Kern aus Tesseract 5.5.5 und Leptonica 1.87.0. Das Docker-Rezept pinnt den Compiler und die SHA-256-Werte beider Quellarchive. Zum Nachbauen `docker build --platform linux/amd64 --output type=local,dest=.local/ocr-runtime extensions/ocr-runtime` ausführen und die erzeugten Dateien mit `ocr-runtime/SHA256SUMS` vergleichen.

Der Worker startet erst für ein ausgewähltes Bild. Chromium dekodiert das Bild, der WASM-Kern erhält begrenzte RGBA-Pixel und genau ein verifiziertes Sprachmodell. Der Worker hat weder Node- noch Vault-Zugriff und seine Netzwerk-Policy erlaubt nur den lokalen KoalaChat-Ursprung. Bilddaten und Ergebnis bleiben im Client.
