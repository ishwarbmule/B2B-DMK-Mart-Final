#!/usr/bin/env bash
# v2 — resume: sources live at /tmp/my-project/android-build root (v1 tar bug),
# SDK+JDK stay on PolarFS, build tree on fast local disk /tmp/bl.
set -e
SRC=/tmp/my-project/android-build
W=/tmp/bl
rm -rf "$W"
mkdir -p "$W/mobile"
tar -C "$SRC" -cf - \
  --exclude=node_modules --exclude=sdk --exclude=jdk21 \
  --exclude=mobile --exclude=.nm-store --exclude=sdk-install.log \
  --exclude=node_modules_sigstore \
  . | tar -C "$W/mobile" -xf -
echo "sources copied: $(ls $W/mobile | wc -l) entries"
cd "$W/mobile"
echo "[npm ci]"
npm ci --no-audit --no-fund 2>&1 | tail -2
test -d node_modules/react-native-screens/common/cpp/react/renderer/components/rnscreens && echo "screens sources OK"
cd android
export JAVA_HOME="$SRC/jdk21"
export ANDROID_HOME="$SRC/sdk"
export GRADLE_USER_HOME=/tmp/gradle-home
echo "[gradle]"
./gradlew bundleRelease assembleRelease --no-daemon \
  -Dorg.gradle.jvmargs="-Xmx3g -XX:MaxMetaspaceSize=768m"
echo "BUILD SUCCEEDED"
ls -la app/build/outputs/bundle/release/ app/build/outputs/apk/release/
