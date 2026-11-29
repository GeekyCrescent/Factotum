# Factotum Alarms (Android)

A small companion app that rings the board's **alarms** like a clock app: it wakes the phone, takes the
screen and rings until it is dismissed, completed or snoozed. It talks to the board's daemon over the
tailnet (`/modules/tasks/phone/…`). What an alarm is, the confirmation and the fallback push are in
`docs/tasks.md` §4; why it is built this way, in `docs/adr/0023-alarms-phone-app.md`.

**Personal, unsupported.** It is built for one owner's phone and is not documented for third parties.
It is not on Play and is installed by hand.

## Build

Needs a JDK 17+ and the Android SDK (platform 36, build-tools 35+). No global Gradle: the wrapper is here.

**`app/google-services.json` is required and is never committed** (it is in `.gitignore`). Create a
Firebase project with an Android app whose package is `dev.factotum.alarms`, download its
`google-services.json` and put it in `apps/android/app/`. Without it the build stops and says so. The
daemon side needs a service account key of the same project (`tasks.phone.fcm`, see
`config.template.json`); without it the app still works, syncing every 15 minutes.

```sh
cd apps/android
echo "sdk.dir=$HOME/Library/Android/sdk" > local.properties   # once
./gradlew test             # the JVM tests of the pure decisions
./gradlew lintDebug        # catches an API above minSdk 31 used without a guard
./gradlew assembleDebug    # app/build/outputs/apk/debug/app-debug.apk
```

## Install and pair

1. Install the APK with `adb install -r` or by hand on the phone (allow installing from that source).
2. Open the app and enter the **https address of the host that keeps the board** — the one you open the
   board with on that host, nothing after the name. Tailscale must be on. Through the other host's relay
   the board's «Alarms phone» sheet tells you which host that is.
3. Grant what the app asks for. Android 16 does not grant the **full-screen** permission at install: the
   app opens the setting. Without it an alarm still rings, as a notice rather than over the lock screen.
   Without **exact alarms** the app confirms nothing, and every alarm goes as the usual push.
4. Pairing is announced to your other devices. One phone at a time: pairing another replaces it.

The footer of the main screen says when the app last synced and how, and whether the board has its FCM
token («FCM · on the board»). Tapping «Synced» syncs now.

## What it keeps

The title and the hour of its future alarms, and of past ones not answered in the last 24 hours (the
alarm screen and a snooze need the title); the board's address, its `deviceId`, a snooze in course and the
actions waiting for network. Nothing else of a card. Its logs carry keys and times, never a title, and
never the FCM token.

pnpm does not see this folder: it has no `package.json`.
