plugins {
    id("com.android.application")
}

// GitHub Actions supplies the run number (so every build can update the previous one)
// and the signing key. Local builds without these produce an unsigned APK.
val ciRunNumber = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
val signingStoreFile: String? = System.getenv("SIGNING_STORE_FILE")?.takeIf { it.isNotBlank() }

// The cTrader Open API app credentials can be baked in from the repo secrets
// CTRADER_CLIENT_ID / CTRADER_CLIENT_SECRET. Without them the app asks for them on its Connect screen.
fun quoted(name: String): String =
    "\"" + (System.getenv(name) ?: "").trim().replace("\\", "\\\\").replace("\"", "\\\"") + "\""

android {
    namespace = "com.gahmed.quicklottrader"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.gahmed.quicklottrader"
        minSdk = 26
        targetSdk = 37
        versionCode = ciRunNumber
        versionName = "1.0.$ciRunNumber"
        buildConfigField("String", "CTRADER_CLIENT_ID", quoted("CTRADER_CLIENT_ID"))
        buildConfigField("String", "CTRADER_CLIENT_SECRET", quoted("CTRADER_CLIENT_SECRET"))
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        create("release") {
            if (signingStoreFile != null) {
                storeFile = file(signingStoreFile)
                storePassword = System.getenv("SIGNING_STORE_PASSWORD")
                keyAlias = System.getenv("SIGNING_KEY_ALIAS")
                keyPassword = System.getenv("SIGNING_KEY_PASSWORD")
                storeType = "pkcs12"
            }
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = if (signingStoreFile != null) signingConfigs.getByName("release") else null
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
