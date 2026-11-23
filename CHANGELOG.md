# vStream changelog

Every update gets a version and a short name, and the studio's top bar shows the running one
(for example **v0.5.0 · Version in the top bar**).

- **New feature** → middle number goes up: 0.4.2 → **0.5.0**
- **Fix or small improvement** → last number goes up: 0.5.0 → **0.5.1**
- **1.0.0** = the first version other people can sign up for

Each version is a git tag (`v0.5.0`) on [akour/vstream](https://github.com/akour/vstream).
The newest entry stays on top, written as `## <version> — <name> (<date>)`.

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
