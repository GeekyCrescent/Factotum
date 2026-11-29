# Factotum Alarms (Android)

A small companion app that rings the board's **alarms** like a clock app: it wakes the phone, takes the
screen and rings until it is dismissed, completed or snoozed. It talks to the board's daemon over the
tailnet (`/modules/tasks/phone/…`). See `docs/tasks.md` once block H lands.

**Personal, unsupported.** It is built for one owner's phone and is not documented for third parties.
It is not on Play and is installed by hand.

## Build

Needs a JDK 17+ and the Android SDK (platform 36, build-tools 35+). No global Gradle: the wrapper is here.

**`app/google-services.json` is required and is never committed** (it is in `.gitignore`). Create a
Firebase project with an Android app whose package is `dev.factotum.alarms`, download its
`google-services.json` and put it in `apps/android/app/`. Without it the build stops and says so. The
daemon side needs a service account key of the same project (`tasks.phone.fcm`, see
`config.template.json`).

```sh
cd apps/android
echo "sdk.dir=$HOME/Library/Android/sdk" > local.properties   # once
./gradlew test             # the JVM tests of the pure decisions
./gradlew assembleDebug    # app/build/outputs/apk/debug/app-debug.apk
```

Install the APK with `adb install -r` or by hand on the phone. Android 16 does not grant the
full-screen permission at install: the app opens the setting where it is granted.

pnpm does not see this folder: it has no `package.json`.
