# Pricing (draft, 2026-11-24)

Decisions so far for the hosted vStream. Costs come from [cost-per-stream-hour.md](cost-per-stream-hour.md).

## Decided

- **Free trial, no permanent free plan at launch.** About 3 streaming hours or 7 days, no card, all features, small "Made with vStream" watermark.
- **Plans by streaming hours per month.**
- **Free games in every plan** (Trivia, Fan Cards); **premium games** on top (open: included in Pro/24-7 or sold as add-on packs).

## Draft plans

| Plan | Price | Hours/month | Our cost (≈ $0.05/h) |
|---|---|---|---|
| Creator | $19 | 60 | ~$3 |
| Pro | $39 | 200, 1080p | ~$10 |
| 24/7 | $79 | unlimited (fair use) | ~$36 max |

Extra hours about $0.30/hour. A small free tier (2–3 h/month, watermark) may come later.

## Assumptions to confirm

- Without a GPU, a stream uses about 2.3 vCPUs at 720p and 3.3 at 1080p (laptop simulation, v0.11.1): 1080p costs ~1.5× 720p. 4K needs GPU servers (a premium tier later). Servers on a provider with included traffic (Hetzner/OVH/Contabo-like; Vultr/DigitalOcean cost more). On AWS, traffic alone would add about $0.30/hour.
- Competitors per month: Restream $19/$49, Streamlabs Ultra $27, StreamYard $45/$89, Ecamm $40.
- A real cloud test should confirm the CPU per stream before prices are final.
