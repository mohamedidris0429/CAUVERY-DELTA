# Cauvery Delta Captain — Android APK Build Instructions

Package ID: `in.cauverydelta.captain`
App Name: `Cauvery Delta Captain`

## Prerequisites
1. Install **Node.js** and **npm**.
2. Install **Android Studio** (Hedgehog or newer) with Android SDK (API 34+), Gradle, and Build Tools.
3. Set `ANDROID_HOME` environment variable pointing to your Android SDK directory.

## Build Steps (Debug APK)
1. Build the production web bundle for Captain:
   ```bash
   npm run build:captain
   ```
2. Initialize Capacitor in the mobile folder (if initializing fresh):
   ```bash
   cd mobile/captain
   npm install @capacitor/core @capacitor/cli @capacitor/android
   npx cap init "Cauvery Delta Captain" "in.cauverydelta.captain" --web-dir dist-captain
   npx cap add android
   ```
3. Place your Firebase project's `google-services.json` inside `mobile/captain/android/app/`.
4. Open the Android project in Android Studio:
   ```bash
   npx cap open android
   ```
   *Alternatively, build directly via Gradle from command line:*
   ```bash
   cd mobile/captain/android
   ./gradlew assembleDebug
   ```
5. The debug APK will be generated at:
   `mobile/captain/android/app/build/outputs/apk/debug/app-debug.apk`
