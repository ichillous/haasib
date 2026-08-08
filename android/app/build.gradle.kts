plugins {
    id("com.android.application")
}

android {
    namespace = "com.chillous.marginal"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.chillous.marginal"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
        resourceConfigurations += listOf("en")
    }

    signingConfigs {
        create("release") {
            val storePathProp = providers.gradleProperty("MARGINAL_STORE_FILE").orNull
            if (storePathProp != null) {
                storeFile = file(storePathProp)
                storePassword = providers.gradleProperty("MARGINAL_STORE_PASSWORD").orNull
                keyAlias = providers.gradleProperty("MARGINAL_KEY_ALIAS").orNull
                keyPassword = providers.gradleProperty("MARGINAL_KEY_PASSWORD").orNull
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            if (providers.gradleProperty("MARGINAL_STORE_FILE").orNull != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // The web assets are hand-authored; leave them byte-for-byte intact.
    androidResources {
        noCompress += listOf("woff2")
    }

    packaging {
        resources.excludes += setOf("META-INF/**")
    }
}
