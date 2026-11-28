# vStream for Android

A remote for vStream: the studio (scenes, chat, games, Go live) in an app of its own. The
stream itself is still made on the Steam Deck or the laptop; the app connects to it.

- **First launch:** enter the studio address (your Deck over Tailscale is filled in). Connect
  Tailscale on the phone first. At home the laptop works too: `http://192.168.x.x:4410`.
- **Can't reach it?** The app says so, with Try again, Open Tailscale and Change the address.
- Full screen, and the screen stays on while a stream runs. Back closes sheets and goes back
  to Scenes; on Scenes it puts the app in the background (it keeps running).
- Links to other sites (YouTube Studio, sign-in pages) open in the browser.
- Starting a stream from the phone uses the phone's microphone (Android asks once).
- Settings → Look → This app: change the studio address.

## Build and install

```bash
bash android/build.sh            # → android/build/vstream.apk
bash android/build.sh install    # build, install on the phone over USB (adb), open it
```

Uses the Android SDK's own tools (`~/Android/Sdk`: aapt2, d8, apksigner) and the JDK, so there
is no Gradle and nothing to download. The APK is signed with `~/.config/vstream/android.jks`
(made on the first build, never committed). **Back that key up:** Android only installs an
update over the app if it's signed with the same key.
