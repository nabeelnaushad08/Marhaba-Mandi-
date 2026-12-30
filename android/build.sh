#!/usr/bin/env bash
# Builds the Marhaba app without Android Studio.  android/build.sh <address of the system> <out.apk> <keystore> [version]
# Needs: JDK, aapt2, zipalign and apksigner, d8 or dx, and ANDROID_JAR (android.jar of Android 14). KEY_PASS holds the keystore's password.
set -euo pipefail
ORIGIN=${1%/}; OUT=$(realpath -m "$2"); KEY=$(realpath "$3"); cd "$(dirname "$0")"; V=$(grep -oP 'int VERSION = \K\d+' src/com/zenthoz/marhaba/Main.java)
B=$(mktemp -d); trap 'rm -rf "$B"' EXIT; mkdir -p "$B/res/values" "$B/gen" "$B/classes" "$B/dex"
[[ $ORIGIN == https://* ]] && PLAIN=false || PLAIN=true
echo "<resources><string name=\"origin\" translatable=\"false\">$ORIGIN</string><bool name=\"plain\">$PLAIN</bool></resources>" > "$B/res/values/built.xml"
aapt2 compile --dir res -o "$B/a.zip"; aapt2 compile --dir "$B/res" -o "$B/b.zip"
aapt2 link -I "$ANDROID_JAR" --manifest AndroidManifest.xml --min-sdk-version 26 --target-sdk-version 34 --version-code "$V" --version-name "$V.0" --java "$B/gen" -o "$B/app.apk" "$B/a.zip" "$B/b.zip"
javac -nowarn -Xlint:-options --release 8 -cp "$ANDROID_JAR" -d "$B/classes" $(find src "$B/gen" -name '*.java') 2>&1 | grep -v "JAVA_TOOL_OPTIONS\|^Note:" || true
[ -f "$B/classes/com/zenthoz/marhaba/Main.class" ]
if command -v d8 >/dev/null; then d8 --min-api 26 --lib "$ANDROID_JAR" --output "$B/dex" $(find "$B/classes" -name '*.class'); else ${DX:-dalvik-exchange} --dex --min-sdk-version=26 --output="$B/dex/classes.dex" "$B/classes"; fi
(cd "$B/dex" && zip -qj ../app.apk classes.dex)
zipalign -f 4 "$B/app.apk" "$B/ready.apk"
apksigner sign --ks "$KEY" --ks-pass env:KEY_PASS --min-sdk-version 26 --out "$OUT" "$B/ready.apk"; rm -f "$OUT.idsig"
apksigner verify --min-sdk-version 26 "$OUT"; echo "built $OUT ($(stat -c %s "$OUT") bytes) for $ORIGIN, version $V"
