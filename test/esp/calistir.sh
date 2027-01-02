#!/usr/bin/env bash
# Gözlük hoparlörü testi: telefonun ses kodu ile kartın gerçek ses kodunu bilgisayarda konuşturur. Android ve kart gerekmez; g++ ve JDK yeter.
set -e
cd "$(dirname "$0")/../.."; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
g++ -std=c++17 -O1 -g -Wall -Wextra -fsanitize=address,undefined -fno-sanitize-recover -pthread -o "$T/kart" test/esp/sahte_kart.cpp
javac -encoding UTF-8 -nowarn -d "$T" native/UmayEspLink.java test/esp/com/umay/gozluk/EspSesTest.java
java -Dstdout.encoding=UTF-8 -cp "$T" com.umay.gozluk.EspSesTest "$T/kart"
