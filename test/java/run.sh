#!/usr/bin/env bash
# Navigasyon ve konuşma algılama testi (Android gerekmez). Kullanım: bash test/java/run.sh <android.jar> <json.jar>
set -e
cd "$(dirname "$0")/../.."; T=$(mktemp -d)
javac -encoding UTF-8 -nowarn -d "$T" -cp "$2:$1" native/Umay{Nav,Vad,Route}.java test/java/com/umay/gozluk/NavTest.java native/UmayWa.java native/UmayAccessService.java
java -Dstdout.encoding=UTF-8 -cp "$2:$T:$1" com.umay.gozluk.NavTest
