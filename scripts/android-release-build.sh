#!/usr/bin/env bash
# DMK Mart B2B — Android release build (v1.0.2 / versionCode 4) in PolarFS-backed
# /tmp/my-project so toolchains survive sandbox recycles and project-dir restores.
set -e
ROOT=/tmp/my-project/android-build
mkdir -p "$ROOT"
cd "$ROOT"
echo "[1/5] JDK 21"
if [ ! -x jdk21/bin/javac ]; then
  curl -sL -o jdk.tar.gz "https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse"
  tar xzf jdk.tar.gz && rm -rf jdk21 && mv jdk-21* jdk21 && rm jdk.tar.gz
fi
./jdk21/bin/javac --version

echo "[2/5] Android SDK"
if [ ! -d sdk/ndk/27.1.12297006 ]; then
  rm -rf sdk
  mkdir -p sdk/cmdline-tools
  cp -r /home/z/my-project/.android-sdk/cmdline-tools/latest sdk/cmdline-tools/latest
  mkdir -p sdk/cmdline-tools/latest/bin
  cat > sdk/cmdline-tools/latest/bin/sdkmanager <<'EOS'
#!/usr/bin/env sh
DIR=$(cd "$(dirname "$0")/.." && pwd)
CP=$(find "$DIR/lib" -name '*.jar' | tr '\n' ':')
exec java -Xmx64m -classpath "$CP" com.android.sdklib.tool.sdkmanager.SdkManagerCli "$@"
EOS
  chmod +x sdk/cmdline-tools/latest/bin/sdkmanager
  yes | ./sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root="$ROOT/sdk" \
    "platform-tools" "platforms;android-36" "build-tools;36.1.0" "ndk;27.1.12297006" \
    > sdk-install.log 2>&1 || tail -5 sdk-install.log
fi
ls sdk/ndk/ sdk/build-tools/ 2>/dev/null

echo "[3/5] mobile sources"
rm -rf mobile
mkdir mobile
tar -C /home/z/my-project/mobile -cf - \
  --exclude=node_modules --exclude=android/app/build --exclude=android/build \
  --exclude=android/.gradle --exclude=ios/Pods . | tar -xf -

echo "[4/5] npm ci"
cd mobile
npm ci --no-audit --no-fund 2>&1 | tail -2
ls node_modules/react-native-screens/common/cpp/react/renderer/components/rnscreens >/dev/null && echo "screens sources OK"

echo "[5/5] gradle release build"
cd android
export JAVA_HOME="$ROOT/jdk21"
export ANDROID_HOME="$ROOT/sdk"
export GRADLE_USER_HOME=/tmp/gradle-home
./gradlew bundleRelease assembleRelease --no-daemon \
  -Dorg.gradle.jvmargs="-Xmx3g -XX:MaxMetaspaceSize=768m" --stacktrace

echo "BUILD SUCCEEDED"
ls -la app/build/outputs/bundle/release/ app/build/outputs/apk/release/
