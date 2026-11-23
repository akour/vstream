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
  streams can share one card. The GPU work is light (drawing 2D layers), and the heavy part
  is the software H.264 encode, which is CPU work.
- **A CPU-only server is limited by single-core speed.** The engine page draws on one core.
  Without a GPU, the Deck's 2.4–3.5 GHz Zen 2 cores fall short of 30 fps (27 fps). A fast
  modern server core would likely make it. That needs testing on the actual server type before
  pricing.
- **Next saving to try:** skip the browser's software H.264 encode and send raw frames to
  FFmpeg's hardware encoder. The encode is likely the largest part of the engine page's
  1.1 threads (not yet profiled with the GPU on).

## Network (per streaming hour)

| Flow | Rate | Per hour |
|---|---|---|
| Stream to YouTube (6000 kbps video + audio) | ~6.2 Mbit/s | ~2.8 GB out |
| Studio window: preview pictures (10 fps JPEG, ~39 KB each) | ~390 KB/s | ~1.4 GB out |
| Studio window: monitor audio (raw PCM, 48 kHz stereo) | ~188 KB/s | ~0.7 GB out |
| Each Twitch/YouTube media layer playing | ~2.5–4 Mbit/s | ~1.1–1.8 GB in |

On a hosted service, the preview and monitor audio go out to the subscriber's browser and count
as paid egress: about 2.1 GB/hour per open window, close to the stream itself. Cheap wins before
launch: compress monitor audio (Opus, ~0.05 GB/h instead of 0.7) and send fewer or smaller preview
pictures when the window is in the background.

## Cost formula

Per streaming hour ≈ (2 CPU threads × price per vCPU-hour) + (GPU share, if any)
+ (2.8 GB + 2.1 GB per open window) × egress price per GB + (1.5 GB per media layer) × ingress price.

Prices are not filled in here; they depend on the provider chosen.
