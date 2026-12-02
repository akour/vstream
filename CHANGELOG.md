# vStream changelog

Every update gets a version and a short name, and the studio's top bar shows the running one
(for example **v0.5.0 · Version in the top bar**).

- **New feature** → middle number goes up: 0.4.2 → **0.5.0**
- **Fix or small improvement** → last number goes up: 0.5.0 → **0.5.1**
- **1.0.0** = the first version other people can sign up for

Each version is a git tag (`v0.5.0`) on [akour/vstream](https://github.com/akour/vstream).
The newest entry stays on top, written as `## <version> — <name> (<date>)`.





## 0.28.2 — Windows stay in step (2026-12-02)

- Fixed: the program flipping between scenes with the phone and the computer both open. Each window kept its own copy of the scenes and pushed it to the engine whenever it reconnected (the phone does that often), so the windows fought over the live scene.
- The backend now keeps the latest scenes: every change from one window shows in the others, a window that reconnects takes the current scenes instead of pushing its old copy, and a restarted engine picks them up too.

## 0.28.1 — Fan Cards fit landscape (2026-11-29)

- On a landscape stage the card machine, card and wall are sized to fit the height, so the machine is a banner again, not the whole top of the stream.
- The chat highlight card is at most 940 wide (centred) instead of the full width in landscape.

## 0.28.0 — Landscape streams (2026-11-29)

- Settings → Picture → **Shape**: Vertical 9:16 (as before) or **Landscape 16:9**. Streams and recordings come out 1280×720 or 1920×1080.
- Switching moves every layer to fit the new stage: full-screen layers stay full, full-width ones grow, the rest keep their size and stay on the stage. Check your scenes after.
- The stage, previews and scene thumbnails follow the shape; safe zones show only for vertical.
- Locked while streaming. A running stream keeps its shape after an engine restart.

## 0.27.3 — YouTube sign-in from the phone, take two (2026-11-28)

- **Fixed:** the phone app passed Google's sign-in reply on to the studio itself, but by then it's in the background and Android cuts it off the network. Now it sends the browser straight to the studio with the reply. The "YouTube connected" page has a **Back to vStream** button on Android.

## 0.27.2 — YouTube sign-in from the phone (2026-11-28)

- **Fixed:** signing in to YouTube (or switching channels) from the Android app ended on "This site can't be reached". Google sends the browser back to the studio's loopback address (`http://127.0.0.1:4410`), which on a phone is the phone itself. During the sign-in the app now answers there itself: it passes Google's reply on to the studio, then the **Back to vStream** button returns to the app. Android app only; update it with `bash android/build.sh install`.

## 0.27.1 — Phone camera connects (2026-11-28)

- **Fixed:** a phone camera stayed on "Connecting" on the Steam Deck. The engine offered the phone only its home-network address, and the Deck's firewall blocked that incoming connection. Chrome offers all its addresses (Tailscale's too, which the firewall lets through) only to a page allowed to use a camera or mic. The engine now has that permission. It never opens a device itself.

## 0.27.0 — Phone camera and mic (2026-11-28)

- **Use your phone as a camera.** With the vStream engine (Deck mode), a Camera layer shows the camera of any device that runs the studio: the phone app, Chrome on the phone, or the laptop's webcam. Add → Camera adds this device's camera. In the layer, pick the device and the lens (front or back).
- **How it works:** the device sends its camera straight to the engine over WebRTC, the way a video call does, on the home Wi-Fi or over Tailscale, with nothing in between. It switches on only while the layer is in the stream, and off a few seconds after. The phone keeps its screen on while it films.
- **Use this device's mic.** While streaming, the mixer's Microphone shows which device the mic comes from, with a button to switch to this one. The other device stops sending its mic.
- The Android app asks once for the camera (and the mic). Update it with `bash android/build.sh install`.

## 0.26.0 — Android app (2026-11-28)

- **vStream for Android** (`android/`): the studio as a remote app of its own (the stream is still made on the Deck or the laptop). It has an app icon, runs full screen and remembers the studio address. The first launch asks for it, with your Deck filled in.
- **Built for a phone:**
  - the screen stays on while a stream runs
  - Back closes sheets and goes back to Scenes
  - the keyboard pushes the page up, so the chat box sits right on it
  - links to other sites (YouTube Studio, sign-in pages) open in the browser
  - uploads use the phone's file picker
  - starting a stream from the phone asks once for its mic
- **Can't reach the studio?** A clear screen offers Try again, Open Tailscale and Change the address.
- Settings → Look → **This app**: shows the studio address and lets you change it.
- **Built with the SDK's own tools:** `bash android/build.sh install` builds the 25 KB APK and installs it over USB. No Gradle. The signing key stays outside the repo (`~/.config/vstream/android.jks`).

## 0.25.0 — Phone (2026-11-28)

Tested on a real phone (Galaxy A26, Chrome) over USB, and fixed what came up.

- **One microphone per stream.** In Deck mode every open studio window sent its own mic to the engine. With the laptop and the phone both open during a stream, the audio would be garbled. Now only the device that started the stream sends its mic (also after a reload), and the engine takes one mic at a time.
- **Add to Home screen.** vStream has an app icon and opens full screen from the home screen, without the address bar (Chrome menu → Add to Home screen / Install app).
- **Typing on the phone.** The keyboard no longer covers the chat box: the page shrinks above it. While typing, the tab bar, the stage and the chat header step aside, and they come back when the keyboard closes (Back included). The chat stays on the newest message, and Send works with the keyboard open (before, the tap could miss and nothing was sent).
- **Dragging on a phone stage** moves a thin layer (a line of text) instead of resizing it. Its finger-sized edge handles used to cover the whole layer.
- **Go live and long sheets scroll** to the end. The checklist used to squash itself and hide its last items, on the desktop too.
- **Add menu on the phone** sits above the tab bar instead of running under it.
- Trivia in Arabic: the studio panel shows أ ب ج د like the stream. A test recording's recap shows only what a test can have (messages, cards, reconnects), not a page of empty viewer boxes.

## 0.24.0 — Arabic games (2026-11-28)

- **Game language: English or العربية.** One switch (Games tab, or Go live) for every game. English stays the default. The studio itself stays in English.
- **On stream in Arabic.** Trivia, Which Came First? and Boss Raid overlays read right to left, with أ ب ج د for the answers. The bundled Cairo font (open license) means Arabic never depends on the machine's fonts. Fan Cards print Arabic titles, rarities and stats, mirrored.
- **Arabic trivia questions.** Trivia uses its own bank of 134 checked questions (Open Trivia DB is English only), in 8 categories: geography, the Arab world, science, history, sports, tech and games, anime and general knowledge. Questions don't repeat until the bank runs out.
- **Arabic everywhere else.** Which Came First? pairs and facts are in Arabic, plus a new "Arab world" topic (in both languages). Bosses have Arabic names and weak spot words, the host bot speaks Arabic (and answers !العاب), and test viewers chat and answer in Arabic.
- **Chat understands Arabic however it's typed:** أ / ا / ب / "الجواب ج" / "ددد", the answer with or without hamza, ة or "ال", ١٢٣ digits, votes like "الأول" / "٢", Arabic weak spot words ("النار", "بالنار"), and "كرت" / "بطاقة" for a card. Latin letters and English names still count too.
- Arabic chat messages, text layers and "Show on stream" highlights read right to left too.

## 0.23.0 — Look and feel pass (2026-11-27)

A full UX review of every screen (desktop, narrow, phone, light and dark, idle and live), and fixes for what it found.

**Fixed**
- The scene menu (Rename, Duplicate, Delete) is no longer cut off by the scene list, and right-click opens it, including on the narrow rail where the ⋯ button is hidden.
- Go live: the Custom RTMP and Test recording icons were squashed into dots. Destinations are now tiles (icon over the name).
- Starting a game from the Games tab no longer jumps the panel to Sources.
- New text layers (and the starter "Welcome to the stream!") start in the clear band under the live badge, not under YouTube's title and chat or behind the games.
- Phone: you can add scenes (a New scene tile), and the chat's message box stays in view however long the chat gets.
- A half-typed stream key no longer carries over when you switch destination.
- Keyboard focus shows on the games list again.
- The Boss Raid overlay wraps long boss names instead of cutting them ("Lava G…").
- Insights leaves test recordings out of the totals and averages (they're still listed).
- Stale text: the "Fan Cards tab" that no longer exists, and a chat empty state that left out Facebook.

**Look**
- Light theme: accent-colored text (links, ranks, host names) is now darkened until it's readable, and the red, green and orange status colors are stronger.
- Disabled buttons are plain grey instead of a muddy brown or red.
- The live stats row shows label and value only (details in the tooltip), and leaves out viewers and likes on a test recording.
- Chat: a tidy header ("Chat from" YouTube, TikTok, Facebook; then Test viewers and Host bot), and the tab badge counts unread messages only.
- The Add menu is grouped (Sources, Chat games) and fits without scrolling.
- Settings has three tabs: Stream, Accounts (YouTube, TikTok and Facebook together) and Look.
- Go live says why the button is disabled ("Fix the item marked ✕ below").
- A visible "New scene" row, a calmer games list, collapsible editing tips, "Safe zones" (not just Shorts), a clearer record icon, and a "Try a test recording" button on an empty Insights page.
- Test viewers follow one rule everywhere: available unless you're live for real.

## 0.22.0 — Facebook chat (2026-11-27)

- **Facebook chat in the games.** vStream reads the comments of your Page's live video every 2 s. Trivia, Which Came First?, Boss Raid, Fan Cards and stats all work with Facebook viewers (shown with a Facebook badge).
- **One-time setup** (Go live → Facebook → Facebook chat): make your own free Meta app, paste its App ID and App secret, then Connect Facebook and pick your Page. The app can stay in development mode. vStream keeps a Page token that doesn't expire. The token and the secret stay in the backend.
- **Starts by itself** when you go live on Facebook, and stops when you end the stream. It can also be connected by hand from the Chat tab.
- **The host bot** comments on your Facebook live video as your Page when that's where you're live.
- Only Pages work: Facebook doesn't let apps read comments on personal-profile lives. If Facebook hides a commenter's name, each of their comments counts as a new player (the Chat tab says so).

## 0.21.0 — Facebook (2026-11-27)

- Go live → Where to → **Facebook**: paste the stream key from Facebook Live Producer → Streaming software. The server (`rtmps://live-api-s.facebook.com:443/rtmp`) is filled in.
- The key stays in vStream's backend, like the YouTube and TikTok keys.
- Facebook chat isn't read yet (it needs a Meta app approved by Facebook).

## 0.20.0 — Host bot and livelier test viewers (2026-11-25)

- **Host bot** (Chat tab → *Host bot*): one clearly named helper, every line marked 🤖, never a fake
  viewer. It announces a game starting (how to play), the Boss Raid weak spot word and the
  winners, and answers **!games**. When chat has been quiet for 3 minutes it gives one tip, at
  most every 5 minutes. It stays silent while chat is busy and while a question or vote is open,
  never posts twice within 45 s, and never repeats itself. It posts in your YouTube chat as your
  channel; until that chat is connected, its lines show only in vStream (to rehearse with).
  Games and stats ignore its lines, so it never answers, votes or hits the boss.
- **Test viewers have personalities**: aces, casuals, guessers, late answerers (to test the
  delay grace), chatty ones and lurkers. Chat comes in waves; answers come as "b", "B!", "bbb",
  "its B i think" or the answer text with typos; between games some chat and ask "!games".
  Still only inside vStream: nothing reaches YouTube or TikTok.
- Trivia understands a letter repeated for emphasis ("bbb", "DDDD").
## 0.19.0 — TikTok (2026-11-25)

- **Stream to TikTok**: Go live → *TikTok*. Paste the server URL and stream key from TikTok LIVE
  Studio (TikTok often gives a new key for each LIVE). The key stays in the backend.
- **TikTok chat in the games**: add your TikTok @username (Go live, or the Chat tab) and every game
  reads your TikTok LIVE chat, with names, pictures and host / mod / subscriber badges. It connects
  by itself when you go live on TikTok, waits if the LIVE hasn't started yet, reconnects if it
  drops, and also works while you stream to TikTok from elsewhere (*Connect TikTok chat*).
- TikTok has no official chat API: this uses the unofficial tiktok-live-connector, which asks the
  Euler Stream sign server to sign the connection (that service sees the @username being read).

## 0.18.0 — Boss Raid and a games hub (2026-11-25)

- New game, **Boss Raid**: a giant boss appears and the whole chat fights it. Every message is an attack, crits fly, and the weak spot word (FIRE, INK…) hits 3× harder. Beat it before the clock runs out: damage becomes points, with bonuses for the last hit and the top hitter. Too slow and it escapes. Then the leaderboard and a tougher boss. Its health grows with every fighter who joins, so small and big chats both get a real fight.
- **Games tab, reorganised:** a list of every game instead of a crowded switcher, a "Now playing" bar on top with Skip and Stop, and a page per game with a back button.
- **One Start button does it all:** it also puts the game on stream (shows its layer, switches to a scene that has it, or adds it to the live scene) and hides the other chat games' layers so their teasers don't pile up.
- **One chat game at a time:** starting Trivia, Which Came First? or Boss Raid stops whichever of them was running. Fan Cards runs alongside any.
- Go live: "Start a game with the stream" now offers every game, not just trivia.
- Test viewers sit at the bottom of the games list, and play Boss Raid too.

## 0.17.1 — Camera lets go (2026-11-25)

- A camera now switches off (and its light goes out) a few seconds after nothing shows it: layer hidden, deleted, or its scene off screen. Before, it stayed on until vStream was closed.
- Scene thumbnails no longer turn a camera on by themselves.
- Fixed: on a phone, the Edit tab crashed to a blank page on a new project.

## 0.17.0 — Game show look (2026-11-25)

- Trivia and Which Came First? got a new look on stream that matches Fan Cards: a solid navy board, bold colours and a big countdown ring.
- Trivia: each answer has its own colour (A blue, B pink, C orange, D green). The right answer glows green on the reveal, and vote bars fill in.
- Which Came First?: big team-coloured cards for 1 and 2, a gold VS badge, a thicker tug-of-war bar, and the fun fact in its own box.
- Leaderboards: gold, silver and bronze for the top three.
- Fixed: a long question could make the board spill past its layer, and confetti stopped at the bottom instead of falling away.

## 0.16.1 — Sign-in without pasting (2026-11-25)

- In Deck mode the laptop runs a small helper (vstream-bridge) on 127.0.0.1:4410: when Google returns there after sign-in, it passes the answer to the Deck and shows "YouTube connected". No address to copy.
- The paste box stays as a fallback for phones and other computers, folded under "Google's page said “This site can't be reached”?".
- install.sh starts the helper only in Deck mode and stops it before running vStream locally (they share the port).

## 0.16.0 — Sign in from the laptop (2026-11-25)

- Signing in to YouTube works when the studio runs on the Deck. Google sends the browser back to 127.0.0.1, which only exists on the Deck, so the laptop showed "This site can't be reached". vStream now says that's expected and asks for that page's address; paste it and press Finish.
- Clear messages for a wrong, cut-off or expired address.

## 0.15.0 — UX pass (2026-11-24)

- Light theme is a mid-grey desk instead of white paper: panels, cards and borders now separate clearly, and all grey text is readable (4.5:1 or better). Dark theme's faintest grey is a little brighter too.
- The right panel is Sources · Chat · Games. The three games sit together under Games (Trivia, Which first, Fan Cards) with a dot when one is running.
- The phone's Games tab now has Which Came First? too (it was missing).
- Monitor labels sit right on top of their monitor, and the Preview monitor has its green outline in studio mode.
- Shorts safe zones are a light dashed guide instead of a hatched curtain over the picture.
- The audio strip fits the window (no sideways scrolling); "Turn on sound" is a small chip under "On-air audio".
- Phone Edit tab: layers, scene settings and audio no longer overlap; the audio channels stack.
- Narrow windows: the Transition button no longer clips.

## 0.14.0 — Website look (2026-11-24)

- The studio now looks like the vStream website:
  - broadcast colors: amber for Go live and Transition, tally red for on air, green for Preview;
  - condensed capitals for headings, scene names and the brand; mono for labels, tags and readouts;
  - the monitors sit on a black stage card with crisp red and green outlines (no glow);
  - a bigger, bolder Transition button.
- Light theme matches the website page: light grey panels, with the monitors still on a black stage.
- The default amber is the website's amber; windows that kept the old default switch to it by themselves.
- Fix: the "Fan Cards" tab no longer wraps onto two lines, and the audio strip fits without a scrollbar.

## 0.13.0 — Which Came First? (2026-11-24)

- New game: two things side by side (Sharks or Dinosaurs?), chat votes 1 or 2.
- Live tug bar, voter faces, halfway hint, last-10-seconds countdown.
- Reveal with the dates, a fun fact, points, streak bonus, confetti and a leaderboard.
- Each question lasts 30s to 10m (default 5m); pick topics: nature, history, tech, games, anime, food.
- Run it from the new **First?** tab; add it from Sources → Which Came First?.

## 0.12.0 — Appearance (2026-11-24)
- **Settings → Appearance**: Theme (Dark, Light or System), Accent color (six presets or any color) and Size (Compact, Normal, Large).
- Saved on each computer, so the laptop and a phone can look different. It never changes the stream.

## 0.11.4 — Studio mode that waits for Transition (2026-11-24)
- Fix: in studio mode, editing the scene that's on air went live immediately. Program now shows a frozen copy of what's on air, so edits in Preview (even of the same scene) stay off air until you press Transition, like OBS.
- Transition is enabled whenever Preview has something new, including edits to the scene already on air (it used to be disabled when Preview and Program were the same scene).
- Studio mode off works as before: edits go straight to the stream.
- One limit: changing a web page's or video's link still shows on both sides, because both use the same source.

## 0.11.3 — Drag layers to reorder (2026-11-24)
- Drag a layer in the list to move it up or down the stack. With a mouse, drag the row; on touch, drag the grip on its left. A line shows where it will land. Alt + ↑/↓ moves the focused layer with the keyboard.
- The up/down/remove buttons are gone from the properties header. Remove is now the 🗑 in the layer's row (on hover, or on the selected row); the Delete key still works.

## 0.11.2 — Tidy header (2026-11-24)
- While live, the stats sit in the same row as "Studio mode" and "Shorts safe zones": one calm row instead of two stacked ones that touched each other. On narrower windows the stats get their own line with proper spacing.
- Fix: installers treated every release as a dependency change (the version number inside the lock file changes), so the studio part couldn't update during a stream. They now compare only the dependencies.

## 0.11.1 — Draws at the stream's size (2026-11-24)
- The program is drawn straight at the stream's resolution (720×1280 for 720p) instead of 1080×1920 and then scaled down: less than half the drawing work. 1080p streams still draw at full size.
- On a simulated 4 vCPU cloud server without a GPU: 30.1 fps with 2.9 % held frames, up from 26.7 fps and 13 %. Streaming no longer needs a GPU.

## 0.11.0 — Lighter windows (2026-11-24)
- An open studio window now uses about 0.25–0.75 GB per hour instead of 2.1 GB:
  - **previews** are WebP, about 200 KB/s with video and 60 KB/s for still scenes (was ~350 KB/s);
  - while the window is **hidden or minimized**, a preview every 2 seconds (about 8 KB/s);
  - **monitor audio** is Opus, and only sent while a source is set to be monitored (was ~200 KB/s raw, always);
  - the **microphone** goes up as Opus, about 11 KB/s (was ~188 KB/s raw).
- Older windows keep working until they're reloaded. The engine still accepts the raw microphone, though they won't play the compressed monitor audio.
- docs/cost-per-stream-hour.md has the new numbers and where the CPU goes: decoding media layers costs most; the recording path is only about 0.5 thread.

## 0.10.0 — Studio and engine, updated separately (2026-11-24)
- vStream is now **two services**, like Deck Studio's dashboard and media engine:
  - the **studio** (the page, scenes, settings, YouTube, chat, games, stats);
  - the **engine** (draws, mixes and sends the stream; plugin pages and media layers).
- **Updates no longer wait for your stream to end.** The studio part installs right away, even while you're live: your stream keeps going, and games pause for a few seconds. The engine keeps its version until no stream is running, then updates itself. The top bar says "engine updates after the stream" while one is waiting.
- Tested:
  - the studio was killed mid-recording, and the engine kept recording at a steady 30 fps;
  - the restarted studio and the open window picked the stream straight back up, and ending it from the window worked;
  - with newer code installed during a recording, the engine wasn't touched until the recording ended, then updated itself 20 seconds later.
- The engine serves its own copy of the page build, so the engine page never changes under a stream.
- The two services talk through a private API protected by a shared secret. Every other request still has to come from vStream's own pages.
- Installers, `deck-install.sh` and `use-deck.sh` handle both services. Dependencies are only reinstalled when they change, and on the Deck the build runs at low priority in case a stream is running. The first install of this version needs no stream running, because it replaces the single service that still contains the engine.
- `npm start` runs both services; `npm run dev` starts the engine for you.

## 0.9.1 — Live stats in one row (2026-11-24)
- The live numbers above the stage (watching now, chat per minute, likes, stream health) are one slim row again instead of a 2×2 block: about 50 px tall instead of about 170. Each shows its label, value and detail; hover for the full text when the window is narrow. Phones keep two per row.

## 0.9.0 — The Deck streams, the laptop controls (2026-11-24)
- **Deck mode** for the laptop: `bash desktop/use-deck.sh` turns this computer's engine off (so only the Deck talks to YouTube and uses its daily allowance) and makes the **vStream** app open the Deck's studio at its Tailscale HTTPS address. `--off` switches back.
- The app window finds the Deck through Tailscale, even when the laptop doesn't use Tailscale DNS. It runs in its own Chrome profile, so the microphone permission and the Deck address stay separate from your everyday Chrome.
- Checked on the Deck: vStream starts at boot without anyone logged in, and it blocks sleep while a stream or recording runs. That lock has been in vStream since the first version and is released as soon as it ends.
- README: how to install, update and use the Deck.

## 0.8.1 — Studio mode like OBS (2026-11-23)
- Scene control is back to how it worked before, like OBS. Edit and Control are one **Studio** screen again (Insights stays).
- **Studio mode** switch above the stage. On: **Preview** (editable) on the left, **Transition** in the middle, **Program** on the right. Click a scene to load it into Preview, edit it, then hit Transition (or Space) to put it on air. Off: one stage with the live scene; clicking a scene switches to it on air and edits go straight to the stream.
- Transition type (Cut, Fade, Slide) and length sit under the Transition button.
- The right side has a **Sources** tab (layers and properties) next to Chat, Trivia and Fan Cards; clicking a layer on the stage opens Sources.
- Phone: the Scenes tab has the Studio mode switch and the Transition button.
- Fix: the selected row in the layers list overlapped the next row and ignored clicks.

## 0.8.0 — New studio design (2026-11-23)
- A new look and layout: the studio is a broadcast desk with three modes. **Edit** builds scenes, **Control** runs the show, **Insights** shows the numbers.
- Control: the scene on air (red) and the next scene (green) side by side; pick next by clicking a scene or pressing 1–9, put it on air with Take or Space. The scene that was on air becomes next.
- Edit: edit any scene without putting it on air; "Shorts safe zones" show where YouTube's buttons, title and chat cover a vertical live; an empty scene offers quick adds.
- Live scene thumbnails in the scenes list (from the engine).
- **Go live** sheet: destination, title and privacy, microphone, opening scene, start trivia / Fan Cards, and checks before you go (engine, YouTube, mic, scene).
- Chat panel with profile pictures and badges; **Show on stream** puts a chat message over the stream for 8 seconds. Test viewers switch for rehearsals.
- Trivia and Fan Cards panels next to the chat, with a warning when the game isn't in the scene on air.
- Insights page: live numbers and charts while streaming, and past streams. A **recap** opens when a stream ends: viewers chart, the busiest chat moments with copyable times, trivia leaders.
- Settings in one place: where the stream is made, YouTube account, quality, bitrate, encoder, transitions.
- Phone layout: stream on top with Scenes, Edit, Games, Chat and Stats tabs.

## 0.7.0 — Steam Deck engine (2026-11-23)
- vStream runs on the Steam Deck: `bash desktop/deck-deploy.sh` sends the code over Tailscale SSH and installs it there as the `vstream` service (`--copy-data` the first time copies the YouTube sign-in, settings, scenes and games). On the Deck it draws your scenes at 30 fps on its graphics chip using about 2 of its 8 CPU threads.
- Fix: on the Steam Deck, hardware video decoding knocked the engine's graphics chip out (Chromium then drew everything in software at ~26 fps). The engine now decodes media layers on the CPU, and media layers pick ~720p (30 fps when offered) instead of 1080p60: a 16:9 video on the vertical canvas is only 608 px tall.
- "End stream" always works: if the engine is stuck, the backend ends the stream itself 10 s later. A stuck encoder can no longer block stopping.
- `/api/engine` reports whether the engine draws on the graphics chip, and the log says when it falls back to software. `VSTREAM_ENGINE_DEBUG=1` logs Chromium's own messages; `VSTREAM_ENGINE_ARGS` adds Chromium flags for one machine.
- The studio accepts being opened from another computer through `tailscale serve` (its HTTPS address is allowed via `VSTREAM_ORIGINS`, which the Deck installer sets). Turning on Tailscale Serve for the tailnet is still to do.
- Installers no longer stop on a first install (the "is it streaming?" check failed when nothing was running yet).

## 0.6.1 — Quiet when idle (2026-11-23)
- With no studio window open and nothing streaming, the engine also stops media layers (Twitch, YouTube, videos); they start again when a window opens. Your scenes idle at about 0.1 CPU thread instead of 1.2.
- The engine waits until a running stream has been picked up again (after an app restart) before going idle.

## 0.6.0 — Stream without a browser window (2026-11-23)
- New **vStream engine**: the backend runs the studio in a hidden browser that draws the program on the graphics chip, mixes the audio and streams. The studio window is now a remote control: it shows the engine's picture (10 fps preview), edits scenes, and sends your microphone. It draws and encodes nothing itself.
- Closing or reloading the studio window never affects the stream, and a stream keeps going (and is picked up again) when the app restarts.
- Monitor audio from the engine plays on this computer's speakers; the mixer's meters show the engine's levels.
- With no window open and nothing streaming, the engine stops drawing and plugin pages are frozen: about 0.1 CPU thread when idle.
- Plugin pages nobody shows are frozen (state kept, no CPU) instead of only not captured.
- Stream panel: "Stream made by" switches between the engine (default) and this window (the old way).
- Camera and screen-capture layers don't work in the engine yet (it has no camera or screen); use "This window" for those.

## 0.5.2 — One less game (2026-11-23)
- A chat game is removed completely: its code, its buttons and settings, its layers and scenes in your saved project (a backup copy is kept), and its saved scores. The games are now Trivia and Fan Cards.

## 0.5.1 — Sign-in survives restarts (2026-11-23)
- Fix: YouTube could sign out after an app restart. Two saves of the same settings file at the same moment shared one temp file and mixed their contents; on the next start the file couldn't be read. Saves to a file now run one at a time, each with its own temp file.
- A damaged settings file is now kept aside (`<file>.broken-<time>`) and reported in the log instead of silently treated as empty.
- Media layers that are still starting (e.g. right after a restart) no longer fill the log with "file not found" errors.

## 0.5.0 — Version in the top bar (2026-11-23)
- The top bar shows the running version and the name of the latest change; hover for the date and commit.
- Says when a newer version is built and waiting for a restart, and when this window needs Ctrl+R.
- This changelog and version tags on GitHub.
- Fix: the top bar shows ● ON AIR when streaming to YouTube (it only did for custom RTMP).

## 0.4.2 — Safe installer (2026-11-23)
- The installer checks again right before restarting the app, so a stream started during the build is never cut.

## 0.4.1 — Lighter plugin layers (2026-11-23)
- Plugin layers in scenes that aren't on screen stop sending frames (pages keep running).
- Plugin frames capped at the stream's 30 fps. Roughly halves the hidden browser's CPU.

## 0.4.0 — Stream stats (2026-11-23)
- Stats column: viewers, peak, average, likes, views, chat rate, chatters, subscribers, cards, fps and bitrate.
- Charts over the whole stream, YouTube stream health, and past streams.

## 0.3.0 — Member & mod cards (2026-11-23)
- Fan cards get a coloured frame and label for channel members, moderators and the host.

## 0.2.0 — Quota-free chat (2026-11-23)
- Chat is read the way youtube.com's chat window reads it, so games keep working when the YouTube API allowance runs out. The API reader is the fallback.

## 0.1.0 — Studio base (2026-11-22)
- Vertical studio, scenes and layers, plugins, media, mixer, YouTube streaming, trivia and fan cards.
