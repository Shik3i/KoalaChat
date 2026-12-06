#!/bin/sh
# Builds the pinned whisper.cpp command line tool for Apple Silicon as one static file, checks it with a
# real transcription inside a sandbox profile and prints the hashes the extension catalog needs.
# Run on a Mac with Xcode command line tools and cmake:  sh scripts/build-whisper-macos.sh
# Output goes to .local/whisper-macos/ (ignored by Git). Needs no CI.
set -eu
TAG=b5454
MODEL_SHA256=422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898
MODEL_URL=https://huggingface.co/ggerganov/whisper.cpp/resolve/f281eb45af861ab5e5297d23694b7d46e090c02c/ggml-base-q5_1.bin
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/.local/whisper-macos"
src="$out/src"
mkdir -p "$out"
[ -d "$src" ] || git clone --depth 1 --branch "$TAG" https://github.com/ggml-org/whisper.cpp "$src"
cd "$src"
cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_METAL=OFF -DGGML_NATIVE=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=12.0
cmake --build build --config Release -j --target whisper-cli
cp build/bin/whisper-cli "$out/whisper-cli"
strip -x "$out/whisper-cli"
codesign --force --sign - "$out/whisper-cli"
cp samples/jfk.wav "$out/jfk.wav"
cd "$out"
[ -f ggml-base-q5_1.bin ] || curl -fsSL -o ggml-base-q5_1.bin "$MODEL_URL"
echo "$MODEL_SHA256  ggml-base-q5_1.bin" | shasum -a 256 -c -
cat > profile.sb <<PROFILE
(version 1)
(allow default)
(deny network*)
(deny file-write*)
(allow file-write* (literal "/dev/null") (literal "/dev/dtracehelper"))
(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))
(allow file-read* (subpath "$out"))
PROFILE
text=$(/usr/bin/sandbox-exec -f profile.sb "$out/whisper-cli" -m "$out/ggml-base-q5_1.bin" -f jfk.wav -of unused -l en -np -ng -nt)
echo "TRANSCRIPT: $text"
echo "$text" | grep -qi "ask not what your country" || { echo "transcription check failed"; exit 1; }
tar -czf whisper-cli-darwin-arm64.tar.gz whisper-cli
echo "archive_size=$(stat -f %z whisper-cli-darwin-arm64.tar.gz)"
echo "archive_sha256=$(shasum -a 256 whisper-cli-darwin-arm64.tar.gz | cut -d' ' -f1)"
echo "binary_size=$(stat -f %z whisper-cli)"
echo "binary_sha256=$(shasum -a 256 whisper-cli | cut -d' ' -f1)"
echo "Archive: $out/whisper-cli-darwin-arm64.tar.gz"
