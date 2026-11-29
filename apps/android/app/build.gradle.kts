import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.gms.google-services")
}

// The owner's Firebase config is not in the repo (requirements §5). Say where it goes, not a stack trace.
if (!file("google-services.json").exists()) {
    throw GradleException("apps/android/app/google-services.json is missing: download it from your Firebase project (package dev.factotum.alarms) and put it there. See apps/android/README.md.")
}

android {
    namespace = "dev.factotum.alarms"
    compileSdk = 36
    defaultConfig {
        applicationId = "dev.factotum.alarms"
        minSdk = 31
        targetSdk = 35
        versionCode = 2
        versionName = "0.2.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions { unitTests.isReturnDefaultValues = true }
}

kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.work:work-runtime-ktx:2.10.2")
    implementation(platform("com.google.firebase:firebase-bom:34.0.0"))
    implementation("com.google.firebase:firebase-messaging")
    testImplementation("junit:junit:4.13.2")
    // org.json is Android's; the JVM tests need a real copy of it.
    testImplementation("org.json:json:20250517")
}
