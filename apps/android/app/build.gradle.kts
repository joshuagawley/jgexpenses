plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.kotlin.serialization)
}

val serverOrigin = providers.gradleProperty("jg.serverOrigin")

android {
    namespace = "com.jgexpenses"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "com.jgexpenses"
        minSdk = 28
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        ndk { abiFilters += "arm64-v8a" }
    }

    buildTypes {
        debug {
            // The emulator's name for the host machine.
            val origin = serverOrigin.getOrElse("http://10.0.2.2:8080")
            buildConfigField("String", "SERVER_ORIGIN", "\"$origin\"")
        }
        release {
            val origin = serverOrigin.getOrElse("https://jgexpenses.joshuagawley.com")
            buildConfigField("String", "SERVER_ORIGIN", "\"$origin\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    // Written by `moon run android:build-core`.
    sourceSets["main"].kotlin.directories.add("core/kotlin")
    sourceSets["main"].jniLibs.directories.add("core/jniLibs")

    testOptions.unitTests {
        isReturnDefaultValues = true
        // Tests run the real core, built for this machine by `moon run android:test`.
        all { it.systemProperty("jna.library.path", rootDir.resolve("../../target/debug").path) }
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.coroutines.android)
    implementation(libs.serialization.json)
    implementation(libs.jna) { artifact { type = "aar" } }

    testImplementation(libs.junit)
    testImplementation(libs.jna)
}
