plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.kotlin.serialization)
}

val serverOrigin = providers.gradleProperty("jg.serverOrigin")
val versionNameProp = providers.gradleProperty("jg.versionName").filter(String::isNotBlank)
val versionCodeProp = providers.gradleProperty("jg.versionCode").filter(String::isNotBlank)
val keystorePath = providers.gradleProperty("jg.keystorePath")
    .orElse(providers.environmentVariable("ANDROID_KEYSTORE_PATH"))
    .filter(String::isNotBlank)
val keystorePassword = providers.gradleProperty("jg.keystorePassword")
    .orElse(providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD"))
val keyAliasProp = providers.gradleProperty("jg.keyAlias")
    .orElse(providers.environmentVariable("ANDROID_KEY_ALIAS"))
val keyPasswordProp = providers.gradleProperty("jg.keyPassword")
    .orElse(providers.environmentVariable("ANDROID_KEY_PASSWORD"))

android {
    namespace = "com.jgexpenses"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "com.jgexpenses"
        minSdk = 28
        targetSdk = 37
        versionCode = versionCodeProp.map(String::toInt).getOrElse(1)
        versionName = versionNameProp.getOrElse("0.1.0")
        ndk { abiFilters += "arm64-v8a" }
    }

    signingConfigs {
        create("release") {
            if (keystorePath.isPresent) {
                storeFile = file(keystorePath.get())
                storePassword = keystorePassword.orNull
                keyAlias = keyAliasProp.orNull
                keyPassword = keyPasswordProp.orNull
            }
        }
    }

    buildTypes {
        debug {
            // Two made-up languages, to find text that cannot be translated and layouts that break.
            isPseudoLocalesEnabled = true
            // The emulator's name for the host machine.
            val origin = serverOrigin.getOrElse("http://10.0.2.2:8080")
            buildConfigField("String", "SERVER_ORIGIN", "\"$origin\"")
        }
        release {
            val origin = serverOrigin.getOrElse("https://jgexpenses.joshuagawley.com")
            buildConfigField("String", "SERVER_ORIGIN", "\"$origin\"")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            if (keystorePath.isPresent) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        // Text that a language lacks, or that nothing shows any more.
        error += listOf("MissingTranslation", "ExtraTranslation", "UnusedResources")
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
        all {
            // Tests run the real core, built for this machine by `moon run android:test`.
            it.systemProperty("jna.library.path", rootDir.resolve("../../target/debug").path)
            // Amounts and dates follow the region, so tests do not take this machine's.
            it.systemProperty("user.language", "en")
            it.systemProperty("user.country", "GB")
        }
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
