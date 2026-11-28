#!/usr/bin/env bash
# Builds the vStream Android remote (android/) into android/build/vstream.apk with the
# Android SDK's own tools: no Gradle, no downloads. Signs it with a key kept outside the
# repo (~/.config/vstream/android.jks; made on the first build). Keep that key: Android
# only installs an update over the app when it's signed with the same key.
#
#   bash android/build.sh            build
#   bash android/build.sh install    build and install on the phone connected over USB (adb)
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
BT="$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)"
PLATFORM="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)"
ANDROID_JAR="$PLATFORM/android.jar"
TARGET_SDK="${PLATFORM##*-}"
MIN_SDK=30

# The app's version follows vStream's (package.json): 0.25.0 → versionCode 2500.
VERSION="$(node -p "require('../package.json').version")"
IFS=. read -r MA MI PA <<<"$VERSION"
CODE=$((MA * 1000000 + MI * 100 + PA))

KEYDIR="$HOME/.config/vstream"
KS="$KEYDIR/android.jks"
PASSFILE="$KEYDIR/android-key.pass"
if [ ! -f "$KS" ]; then
  mkdir -p "$KEYDIR" && chmod 700 "$KEYDIR"
  umask 077
  head -c 24 /dev/urandom | base64 | tr -d '/+=' > "$PASSFILE"
  keytool -genkeypair -keystore "$KS" -storepass "$(cat "$PASSFILE")" -alias vstream -keyalg RSA -keysize 3072 -validity 20000 -dname "CN=vStream" >/dev/null 2>&1
  echo "Made a signing key: $KS (keep it; updates need the same key)"
fi

rm -rf build && mkdir -p build/res build/gen/com/akour/vstream build/classes build/dex
cat > build/gen/com/akour/vstream/BuildInfo.java <<EOF
package com.akour.vstream;
final class BuildInfo { static final String VERSION = "$VERSION"; }
EOF

"$BT/aapt2" compile --dir res -o build/res/res.zip
"$BT/aapt2" link -I "$ANDROID_JAR" --manifest AndroidManifest.xml -A assets -o build/unsigned.apk \
  --java build/gen --min-sdk-version "$MIN_SDK" --target-sdk-version "$TARGET_SDK" \
  --version-code "$CODE" --version-name "$VERSION" build/res/res.zip
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$ANDROID_JAR:$BT/core-lambda-stubs.jar" -d build/classes \
  $(find src build/gen -name '*.java') 2>&1 | grep -v '^Note:' || true
[ -n "$(find build/classes -name '*.class' | head -1)" ] || { echo "Java build failed"; exit 1; }
"$BT/d8" --min-api "$MIN_SDK" --lib "$ANDROID_JAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q -j ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk
"$BT/apksigner" sign --ks "$KS" --ks-pass "file:$PASSFILE" --ks-key-alias vstream --out build/vstream.apk build/aligned.apk
rm -f build/unsigned.apk build/aligned.apk build/vstream.apk.idsig
echo "Built android/build/vstream.apk (v$VERSION, code $CODE, target SDK $TARGET_SDK)"

if [ "${1:-}" = install ]; then
  adb install -r build/vstream.apk
  adb shell monkey -p com.akour.vstream -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
fi
