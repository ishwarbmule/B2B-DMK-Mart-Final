#!/usr/bin/env bash
# v3 — gradle only (sources + node_modules + SDK + JDK all in place)
set -e
cd /tmp/bl/mobile/android
export JAVA_HOME=/tmp/my-project/android-build/jdk21
export ANDROID_HOME=/tmp/my-project/android-build/sdk
export GRADLE_USER_HOME=/tmp/gradle-home
./gradlew bundleRelease assembleRelease --no-daemon \
  -Dorg.gradle.jvmargs="-Xmx3g -XX:MaxMetaspaceSize=768m"
echo "BUILD SUCCEEDED"
ls -la app/build/outputs/bundle/release/ app/build/outputs/apk/release/
