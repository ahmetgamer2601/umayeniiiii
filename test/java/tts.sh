#!/usr/bin/env bash
# Ses motoru testi. Önce: node scripts/prepare-www.mjs. Kullanım: bash test/java/tts.sh <onnxruntime-1.16.3.jar (Maven, masaüstü)> [çekirdek]
set -e
cd "$(dirname "$0")/../.."; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
node test/tts-ref.cjs "$T"
javac -encoding UTF-8 -nowarn -d "$T" -cp "$1" native/UmayTts.java test/java/com/umay/gozluk/TtsTest.java
java -Dstdout.encoding=UTF-8 -cp "$1:$T" com.umay.gozluk.TtsTest "$T" "${2:-4}"
