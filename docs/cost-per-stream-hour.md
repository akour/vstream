# What one stream costs to run (measured 2026-11-23, v0.7.0)

Measured on the Steam Deck (AMD Van Gogh APU: 4 Zen 2 cores / 8 threads, RDNA2 graphics)
running the vStream engine as a service, streaming the real "Main VOD" scene: a YouTube video
layer (picked at 720p60), a ticker plugin, two text layers and the Fan Cards layer, 720×1280 output
at 30 fps. Each figure is the average of a 40–60 s test recording, with one studio window open.

## Compute

| | With the graphics chip (normal) | Without a GPU (software, like a plain cloud CPU server) |
|---|---|---|
| Engine frame rate | 29.7–30.1 fps | 27.2 fps |
| Frames held (repeated) | 1.3–1.9 % | 12.3 % |
| CPU used, whole app | 1.9–2.1 threads | 2.2 threads |
| Busiest single process | engine page, 1.1 threads | engine page, 1.6 threads (one core maxed) |
| Chip power (APU) | ~6 W (idle: 4 W) | ~14 W |
| Temperature | 60–74 °C | 81 °C |

Where the CPU goes with the GPU on: engine page 1.1 threads (H.264 encoding in software and
media decoding), FFmpeg 0.2 (hardware `h264_vaapi` encode), Chromium's GPU and browser processes
about 0.4 together, the Node server 0.1. With no window open and nothing streaming, the whole app
idles at about 0.1 thread.

What this means for the website:
- **Per stream, plan on about 2 CPU threads plus a GPU share.** On a server with a GPU, many
  streams can share one card. The GPU work is light (drawing 2D layers); the heavy parts are
  decoding media layers and the software H.264 encode, both CPU work.
- **A CPU-only server works since v0.11.1** (the program is drawn at the stream's 720p instead of
  1080p). Simulated on the laptop limited to 4 vCPUs (2 cores + SMT, like a cloud "4 vCPU" plan),
  GPU off, real scene with a YouTube video: **30.1 fps, 2.9 % held, 2.0 of 4 vCPUs**. Before the
  change: 26.7 fps, 13 % held, with one core maxed by drawing.
- **By resolution, CPU-only** (laptop simulation, v0.11.1, GPU off, software x264 in FFmpeg, real
  scene with a YouTube video, 40 s each):

  | Stream | Server | Result | vCPUs used |
  |---|---|---|---|
  | 720p, 6 Mbps | 4 vCPU | 30 fps, 2.7 % held | 2.3 |
  | 1080p, 8 Mbps | 4 vCPU | 30 fps, 5–6 % held (tight) | 3.2 |
  | 1080p, 8 Mbps | 8 vCPU | 30 fps, 2.4 % held | 3.3 |

  So plan ~2.3 vCPU per 720p stream and ~3.3 per 1080p stream (an 8 vCPU server: 3 × 720p or
  2 × 1080p). 4K would need GPU servers with hardware encoding and a different frame path.
- **(Before v0.11.1) A CPU-only server was limited by single-core speed.** The engine page draws on one core.
  Without a GPU, the Deck's 2.4–3.5 GHz Zen 2 cores fall short of 30 fps (27 fps). A fast
  modern server core would likely make it. That needs testing on the actual server type before
  pricing.
- **Where the CPU goes** (laptop, profiled per thread, v0.10): decoding a media layer's video is
  the biggest single item (~0.35–0.4 thread for a 720p60 YouTube video); the whole recording path
  (browser H.264 encode + FFmpeg) is only ~0.5 thread. Sending raw frames to FFmpeg's hardware
  encoder would save at most ~0.3, so it isn't worth its risk yet.

## Network (per streaming hour)

Since v0.11.0 (measured on the laptop with the same scenes, the YouTube video layer playing):

| Flow | Before (v0.10) | Now | Per hour now |
|---|---|---|---|
| Stream to YouTube (6000 kbps video + audio) | ~6.2 Mbit/s | same | ~2.8 GB out |
| Window: preview pictures, window on screen | ~350–390 KB/s (JPEG) | ~200 KB/s with video, ~60 KB/s for still scenes (WebP) | ~0.2–0.7 GB out |
| Window: preview pictures, window hidden or minimized | same as on screen | ~8 KB/s (one picture every 2 s) | ~0.03 GB out |
| Window: monitor audio | ~190–210 KB/s raw, always | Opus, only when a source is monitored: ~12 KB/s with sound, ~0 for silence | ≤0.04 GB out |
| Window → engine: microphone | ~188 KB/s raw | ~11 KB/s Opus | ~0.04 GB in |
| Each Twitch/YouTube media layer playing | ~2.5–4 Mbit/s | same | ~1.1–1.8 GB in |

An open window now costs about 0.25–0.75 GB/hour instead of 2.1 GB. WebP previews take ~22 ms per
picture to encode instead of ~9 ms for JPEG (about +0.13 CPU thread at 10 pictures a second, only
while a window is on screen), a fair trade when the engine runs in the cloud and pays for traffic.

## Cost formula

Per streaming hour ≈ (2 CPU threads × price per vCPU-hour) + (GPU share, if any)
+ (2.8 GB + ~0.5 GB per open window) × egress price per GB + (1.5 GB per media layer) × ingress price.

Prices are not filled in here; they depend on the provider chosen.
