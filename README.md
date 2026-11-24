# vStream: Vertical Stream Studio

A browser-based, vertical-first (1080×1920) streaming studio for YouTube Shorts live and other vertical platforms. Version 1 runs locally: the studio runs in your browser and a small Node backend pushes the stream with FFmpeg.

## Run

```bash
npm install
npm run dev        # http://127.0.0.1:4400 (hot reload; starts the engine too, on 4401)
# or
npm run build && npm start   # studio + engine
```

`npm run start:studio` and `npm run start:engine` run the two services separately (how the desktop app runs them).

Needs Node 20+, FFmpeg on PATH and a Chromium-based browser (Chrome, Edge or Brave) for the studio. Plugins also need a Chromium binary on the backend. It is found automatically (system Chrome/Chromium, or a Playwright or Puppeteer download in `~/.cache`); set `CHROME_PATH` to override. The server listens on 127.0.0.1 only.

## Desktop app

```bash
npm run app:install
```

This builds vStream and installs it like Deck Studio:
- two per-user systemd services: `vstream.service` (the studio, http://127.0.0.1:4410) and `vstream-engine.service` (the engine, port 4411);
- a launcher that opens Chrome in app mode;
- a "vStream" entry in the app menu.

App data lives in `~/.local/share/vstream/data`. The first install copies the project, settings and uploads from `data/`. Re-run the command after code changes to rebuild and restart. `npm run dev` stays separate: port 4400, repo `data/`.

## Two services: studio and engine

Like Deck Studio's dashboard and media engine, vStream runs as two services:

| | Studio (`server/index.mjs`) | Engine (`server/engine-main.mjs`) |
|---|---|---|
| Does | studio page, scenes, settings, YouTube, chat, trivia, Fan Cards, stats | the hidden engine browser (draws, mixes, encodes), FFmpeg output, plugin pages, media layers |
| Updates | right away, even during a stream (games pause for a few seconds) | only when no stream runs; otherwise it updates itself when the stream is over |

- Pages keep using plain same-origin URLs: each service answers its own paths and proxies the other's (`server/split.mjs` lists which are which).
- The engine serves its own copy of the page build, taken when it starts, so the engine page never changes under a stream.
- The two talk through a private API (`/internal/…`) with a shared secret (`internal.token` in the data folder): the engine asks the studio for the YouTube stream address and reports going live or ending; the studio asks the engine for its status and to stop.
- The top bar says when the engine still runs an older version ("engine updates after the stream").
- This is the cut needed for the hosted version: the studio becomes the subscriber's always-on brain, and each live stream gets its own engine.

## Steam Deck (the streaming machine)

vStream can run on a Steam Deck on your tailnet, while this computer is only the control room:

```bash
bash desktop/deck-deploy.sh --copy-data   # first time: install on the Deck, copy sign-in, settings, scenes
bash desktop/deck-deploy.sh               # later updates
bash desktop/use-deck.sh                  # this computer: engine off, the vStream app opens the Deck's studio
bash desktop/use-deck.sh --off            # run vStream on this computer again
```

On the Deck, vStream is a user service that starts at boot. It is published on the tailnet with `tailscale serve` at `https://<deck>.<tailnet>.ts.net/`, so the microphone works over HTTPS. The app window finds the Deck through Tailscale even without Tailscale DNS. While a stream or recording runs, vStream blocks sleep (systemd-inhibit) on whichever machine makes it.

## What works (milestone 1)

- **Canvas** 1080×1920 at 30 fps.
- **Sources as layers:** camera (pick device, fill/fit, mirror), screen share, images (uploaded to `data/uploads`) and styled text. Drag to move (snaps to edges and center; Alt disables snapping). Use the handles to resize (Shift keeps proportions). Arrow keys nudge (Shift moves 10 px); Delete removes. You can show/hide, lock and reorder layers.
- **Scenes:** add, rename (double-click), duplicate, reorder and delete. Saved to `data/project.json`.
- **Studio mode:** edit the preview on the left while the program plays on the right, then press **Transition** (or Space). With studio mode off, edits go straight to live.
- **Transitions:** cut, fade, slide (vertical push), with an adjustable duration.
- **Output:** *Test recording* writes `data/recordings/test-*.flv`; *Live (RTMP)* streams to YouTube or any RTMP server. The stream key is stored only in `data/settings.json` (mode 600) and is never sent back to the browser. You can pick the x264, NVENC or VAAPI encoder.

## Media sources (smooth video)

A **Media** layer plays video from a link (Twitch, YouTube, Kick, `.m3u8`, `.mp4`; anything yt-dlp opens) or from an uploaded video file. Like Deck Studio, the backend resolves the link with yt-dlp. FFmpeg then repackages the stream without re-encoding (about 2% CPU) into a short live HLS playlist under `/media/<layer>/`. The studio plays it with hls.js, so your browser decodes it in hardware and draws it straight onto the canvas. Live streams are re-resolved automatically if they drop or their link expires. Sound goes through the Audio mixer.

Use this for video rather than a plugin. A video page as a plugin is rendered off-screen and captured as images (12 fps measured for a Twitch player under load). Plugin layers that point at Twitch, YouTube or Kick offer a one-click **Convert to Media source**.

## Plugins (milestone 2)

A plugin layer is a web page, like an OBS browser source. The backend renders it in headless Chromium at the layer's exact size, and frames stream to the studio over `/ws/plugin`. They're PNG with alpha when *Transparent background* is on, JPEG otherwise.

- **Built-in plugins** live in `plugins/<id>/` (`index.html` + `plugin.json`) and are served at `/plugins/<id>/`. The `params` in `plugin.json` show up as fields in Properties and are passed to the page as URL query parameters. The current built-ins are `clock` and `ticker`.
- **Custom URL:** any http(s) page, such as alert widgets or your own page. There's a *Custom CSS* field and *Reload page*.
- Every plugin layer in every scene stays loaded, so scene switches are instant and game pages keep their state. A page closes 15 s after its layer is removed.
- Each page gets its own headless window, because Chromium only paints the front tab of a window.
- **Plugin audio** works like OBS's "Control audio via OBS". A script injected into each plugin page taps everything the page plays: `<audio>`/`<video>` (including Twitch/YouTube players) and Web Audio. It sends this as 48 kHz PCM to the studio, where the **Audio mixer** gives each source a meter, volume (0–150%), mute and monitoring mode:
  - *Monitor off*: stream only.
  - *Monitor only*: you hear it, the stream doesn't.
  - *Monitor and output*: both.

  Only sources in the live scene are heard, and they cross-fade with transitions. Audio inside cross-origin iframes within a plugin page isn't captured. Browsers need one click before audio starts (*Enable audio*).

## How output works

```
program canvas ─▶ scaled to Quality (720×1280 default) ─▶ WebCodecs H.264 (slot-stamped, 1 per 1/30 s)
mixer stream mix ─▶ AudioWorklet ─▶ raw PCM (48 kHz stereo)
   ──WebSocket /ws/ingest──▶ backend wraps H.264 in IVF (timestamp = slot) ─▶ FFmpeg
   FFmpeg: decode, constant 30 fps (held frame for skipped slots), scale, VAAPI/x264 + AAC ─▶ RTMP / file
```

Why this design (measured on this laptop):
- **Encoding in the browser:** Chrome on Linux has only a software H.264 encoder, even with VAAPI flags on this AMD GPU. It manages about 40 fps at 1080×1920 with nothing else running, but only about 20 in a real session, which dropped a third of the frames. 720×1280 is 2.25× less work. The **Quality** setting (Stream panel) offers 720p (smooth) or 1080p (needs CPU headroom).
- **Why not raw frames:** a browser WebSocket tops out around 30 MB/s here, which is 4 raw 1080×1920 frames per second.
- **Timing:** frames are stamped with their 1/30 s slot. MediaRecorder re-stamps frames, which shrank the video timeline whenever the studio stalled. Skipped slots stay gaps in time, so the video always equals real time and stays locked to the continuous PCM audio.
- **Render clock:** a Web Worker drives it, so output keeps running in a background tab. Queued ticks after a busy moment are coalesced. When you edit the live scene, the editor reuses the program frame.

The Stream panel shows render fps, late ticks, worst gap, and fresh vs held frames while running. The same numbers are reported to `GET /api/diag`, with each plugin's fps.

**Encoder tip:** 1080×1920 with full-motion plugins (e.g. a Twitch player) can push x264 below real time on a laptop CPU. *VAAPI* is the default because it keeps up on this machine (tested at 1.2×). Pick x264 if VAAPI is unavailable; NVENC needs a working NVIDIA driver.

## Chat games: Trivia (milestones 3–4)

- **Run it** from the **Games** panel. *Add trivia overlay to scene* places the overlay plugin. Then *Start trivia*, *Reveal now / Next question*, or *Stop*.
- **Questions** come from Open Trivia Database (free, no key). A session token avoids repeats. The client respects the 1-request-per-5-s limit and falls back to built-in questions when offline.
- **Answers:** chatters type `A`, `B`, `C` or `D` (also `b`, `!c`, `d)`). Only a viewer's first answer counts.
- **Stream delay:** answers are judged by when they were *sent*, which is YouTube's timestamp. They count until *answer time + stream delay*, plus a short grace for chat delivery. Viewers who see the stream late are never counted late.
- **Points:** speed points are measured from when the viewer could first see the question (100 base + up to 50 for speed).
- **Flow:** question → "time's up, checking answers" → reveal (correct answer, percentages, fastest players) → leaderboard → next round. There's a final results screen at the end.
- **Leaderboard:** one per stream, saved in `data/trivia.json`. *New leaderboard* clears it.
- **Rehearsal:** a test chat box and *Test players* (simulated viewers) let you play without going live.
- **Chat source:** the YouTube chat of the broadcast you go live with. It connects automatically (see below). There's nothing to set up in the Games panel.

## YouTube: one sign-in for streaming and chat

Stream panel → **YouTube**:
1. *Use Deck Studio's Google credentials*, or paste a Desktop-app OAuth client JSON.
2. *Sign in with Google* (`youtube.force-ssl`, the same scope Deck Studio uses).
3. Set a title and privacy, then **Start streaming**.

vStream then follows Deck Studio's order:
- It gets the RTMP address and key from a reusable "vStream" stream input (variable resolution, so 1080×1920 goes out as a vertical/Shorts live). The key never reaches the browser.
- Once the feed is active, it creates the broadcast, binds it, moves it live, and the chat games start reading its chat.
- **End stream** ends the broadcast (YouTube's auto-stop is also on).

*Custom RTMP* remains available for other platforms (server URL + key).

## Next milestones

- All-time leaderboard across streams.
- More chat games: chat controls one character, avatar races or battles.
- Cloud relay, then a mobile app.

## What can end a stream

Only three things: **End stream** in vStream, **End stream** on YouTube (vStream notices within ~20 s and stops its output), or the laptop powering off. Everything else is survived:

- **vStream window closed, reloaded or crashed** — the stream lives in the backend, which keeps the feed alive with the last frame and silence; open vStream again and it rejoins (click once to bring the audio back if Chrome asks).
- **Network drop / FFmpeg exit / stalled RTMP** — FFmpeg is restarted to the same destination until it's back. YouTube broadcasts are created with auto-stop **off**, so a gap never ends them.
- **Backend restart (crash, update)** — the session is saved in `data/live-session.json` and resumed on startup, unless the machine was rebooted since (then the leftover YouTube broadcast is ended).
- **Lid close / idle suspend** — blocked with `systemd-inhibit` while a stream runs.
