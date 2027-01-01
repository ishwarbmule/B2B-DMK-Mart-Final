#!/usr/bin/env bash
# Patch autolinked RN library build.gradle files (node_modules) for the
# sandbox: Aliyun mirrors first, Maven Central removed.
#
# Why: Maven Central (repo.maven.apache.org) rate-limits this sandbox IP with
# HTTP 429 and Gradle ABORTS resolution on 429 instead of failing over to the
# next repository. The Aliyun mirrors are full Central mirrors, so replacing
# mavenCentral() with them is safe; google() serves the androidx artifacts.
#
# Run after `npm install` inside mobile/ (node_modules is not committed).
set -e
cd "$(dirname "$0")/../mobile/node_modules"

python3 <<'EOF'
import re, os

files = [
    "./react-native-safe-area-context/android/build.gradle",
    "./@react-native-async-storage/async-storage/android/build.gradle",
    "./@react-native-community/geolocation/android/build.gradle",
    "./react-native-screens/android/build.gradle",
    "./react-native-image-picker/android/build.gradle",
]

ALIYUN = [
    "https://maven.aliyun.com/repository/central",
    "https://maven.aliyun.com/repository/public",
    "https://maven.aliyun.com/repository/google",
]

for p in files:
    if not os.path.isfile(p):
        print("skip (missing):", p)
        continue
    s = open(p).read()
    if "maven.aliyun.com" not in s:
        inject = "repositories {\n" + "\n".join(f"    maven {{ url '{u}' }}" for u in ALIYUN)
        s = s.replace("repositories {", inject)
    s = re.sub(r"^\s*mavenCentral\(\)\s*$\n?", "", s, flags=re.M)
    open(p, "w").write(s)
    print("patched:", p, "| aliyun:", s.count("aliyun.com"), "| mavenCentral left:", s.count("mavenCentral()"))
EOF
echo "done"
