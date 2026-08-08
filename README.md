# Marginal

An Android bullet journal, built from the `Bullet Journal App v4` design in
`Bullet journal mobile app design (1)/`.

One day at a time: tasks, events and notes captured in the order you think of
them. Five marks, four feels, no account, no network.

```
•  task      ○  event      –  note      ✕  done      •̶  dropped
```

## Install it on the phone

1. Download `marginal-1.0.apk` onto the device.
2. Open it. Android will ask to allow installs from whatever app is doing the
   opening (Files, Chrome, Drive) — that toggle is per-app and can be turned
   back off afterwards.
3. Play Protect may show a "unknown app" notice because the APK is signed with
   a personal key rather than a Play Store one. Choose **Install anyway**.

Requires Android 8.0 or newer. The APK is ~410 KB.

## What's in it

- **Today** — the daily log for one day, in capture order, with a time gutter
  for anything scheduled. Arrows walk day to day; tapping the date returns to
  today.
- **Carried over** — open tasks from earlier days gather above today's log so
  nothing quietly disappears. Each can be completed, moved to today or tomorrow,
  or dropped.
- **Journal** — every note, newest day first.
- **Calendar** — a month at a glance, dotted on days that hold entries.
- **Search** — across every entry, filtered by kind or status.
- Tap a task to complete it. Tap anything else — or press and hold, or use the
  ⋯ — to edit, drop, move or delete it. Every change offers an undo.
- **Four feels** (Paper, Minimal, Editorial, Nebula) × light/dark/system,
  switchable any time from Settings.
- Export and restore a JSON backup through the system file picker.

Entries live in the app's own storage on the device and are included in Android
backups. Nothing is sent anywhere.

## How it's put together

```
android/
  app/src/main/java/com/chillous/marginal/MainActivity.java   the shell
  app/src/main/assets/www/                                     the app
    index.html  app.css  app.js  fonts/
```

The interface is a self-contained web app; the shell is a single Java activity
around a WebView with no third-party dependencies, which is why the APK is
under half a megabyte.

Two details worth knowing:

- The assets are served over a virtual `https://appassets.androidplatform.net`
  origin rather than `file://`, so the page gets a real security origin and
  local storage persists the way it does in a browser.
- The activity runs edge to edge and hands the system bar and keyboard insets
  to CSS as custom properties, so the layout sits correctly under a punch-hole
  camera and lifts above the keyboard.

Fonts (Geist, Shantell Sans, Newsreader) are bundled as variable woff2 subsets,
so the app renders identically with no network.

## Building

```sh
cd android
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
```

For a release build, supply a keystore:

```sh
./gradlew assembleRelease \
  -PMARGINAL_STORE_FILE=/path/to/keystore.jks \
  -PMARGINAL_STORE_PASSWORD=… -PMARGINAL_KEY_ALIAS=… -PMARGINAL_KEY_PASSWORD=…
```

Without those properties the release build is left unsigned. CI builds a debug
APK on every push and attaches it to the run.

### Note on the signing key

The delivered APK is signed with a key generated for that build. Android only
allows an app to be upgraded in place by an APK signed with the same key, so
keep that keystore if you want to update rather than reinstall. Reinstalling
with a different key means uninstalling first — export a backup from Settings
before doing that.

## Where this differs from the prototype

The design is a prototype: it has a fixed "today" of 12 May 2025, seeded
entries and no storage. Turning it into an app added the parts a prototype
doesn't need to have.

- Real dates, and the day rolls over while the app is open.
- Entries persist, and survive a reinstall via export/restore.
- **New entries land on the day you're looking at**, not always today, so
  planning ahead on a future day works. The button says which day it means.
- Added "Move to today" and "Move to tomorrow" — migration is the one bullet
  journal gesture the v4 prototype dropped, and carried-over tasks need it.
- Added a Settings screen. The prototype changed feel and theme through its
  preview toolbar, which doesn't ship; theme also follows the system by default.
- The sample entries from the prototype are still available, on demand, from
  Settings.
- The date header was re-laid-out to two rows: at 360 dp the eyebrow, the Today
  pill and the day arrows collided on one line.
