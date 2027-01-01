/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

pluginManagement {
  repositories {
    // Aliyun central mirror first — Maven Central (repo1.maven.org) rate-limits
    // some build environments with HTTP 429, which aborts Gradle resolution
    // even when later repositories could serve the artifact.
    maven { url = uri("https://maven.aliyun.com/repository/central") }
    maven { url = uri("https://maven.aliyun.com/repository/public") }
    maven { url = uri("https://maven.aliyun.com/repository/google") }
    google()
    gradlePluginPortal()
    mavenCentral()
  }
}

// plugins { id("org.gradle.toolchains.foojay-resolver-convention").version("1.0.0") } // removed — system JDK present, no toolchain provisioning needed

include(
    ":react-native-gradle-plugin",
    ":settings-plugin",
    ":shared",
    ":shared-testutil",
)

rootProject.name = "gradle-plugin-root"
