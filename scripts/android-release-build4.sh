#!/usr/bin/env bash
# v4 — gradle only, memory-lean for the 4GB sandbox (no swap):
#   gradle.properties default heap 2048m (no -D override), kotlin in-process
#   (no separate kotlin daemon), max 2 workers.
set -e
cd /tmp/bl/mobile/android
export JAVA_HOME=/tmp/my-project/android-build/jdk21
export ANDROID_HOME=/tmp/my-project/android-build/sdk
export GRADLE_USER_HOME=/tmp/gradle-home
./gradlew bundleRelease assembleRelease --no-daemon \
  -Porg.gradle.workers.max=2 \
  -Pkotlin.compiler.execution.strategy=in-process
echo "BUILD SUCCEEDED"
ls -la app/build/outputs/bundle/release/ app/build/outputs/apk/release/
