# Beatroom

[简体中文](README.md) · **English**　｜　Windows x64 · [Apache-2.0](LICENSE)

**Get the transition right, then play the whole song.** Beatroom is a local drum practice app. Click a bar to hear the drummer, slow down the tricky beats and loop them. When you're ready, mute the drums and take over.

[**Download v0.12.0**](https://github.com/njueeRay/beatroom/releases/tag/v0.12.0)　·　[**Watch the demo**](docs/demo.md)　·　[Listen to Night Ride](docs/media/night-ride.mp3)　·　[Setup and upgrades](docs/download.md)

[![Follow the moving drum score in Night Ride. Click for the demo.](docs/media/practice-preview.png)](docs/demo.md)

## Try a two-beat transition in Night Ride

Download the Windows x64 ZIP and `SHA256SUMS.txt` from the release page. [Verify the checksum](docs/download.md), extract the full archive and launch **`App/Beatroom.exe`**. The portable app is unsigned and the interface is in Chinese. The demo and 71 drills work offline without an analysis engine or AI assistant.

Open 《夜航》 (Night Ride). In 练习 → 选段循环, select **bar 4, beat 4 through bar 5, beat 1**. Click 设为循环 to include both beats. Set the speed to 75%, select 只听鼓 (drums only) and press Space.

| Count | Four | And | One | And |
| --- | --- | --- | --- | --- |
| Play | Snare | Snare | Kick and crash together | Hi-hat |

If you land late on “one,” isolate the kick with 练习 → 分层拆练 → 只练底鼓. Add your hands back in, switch to 去鼓伴奏 (backing track) and extend the loop by one bar on each side. Can you keep time through the change?

[Practice guide](docs/practice.md) · [Memorizing a groove](docs/memory.md) · [Support](SUPPORT.md)

## Bring your own music

| Starting point | What to do |
| --- | --- |
| MP3 or WAV | [Set up local analysis](docs/analysis.md). Import a recording up to 300 MiB for a drum stem, backing track and draft score. |
| Score and recording | Open the same recording in your library. Choose 校谱 → 导入乐谱并对齐. Check the first drum hit or a lyric cue, then audition changes before saving. |
| LRC lyrics | Import the file and jump to the chorus under 练习 → 定位 → 歌词与提示. Bookmark it for next time. |
| A tricky rhythm | Search 基本功 for 手脚不协调 (coordination) or 加花 通鼓 (tom fills). Learn the motions on the grid, then switch to staff notation. |

Quiet hits, instrument assignments and meters may need [a second listen](docs/review.md). Loop counts track playback. Beatroom does not record or grade your performance.

![Drill 03. Play eight even hi-hat taps, double the kick on beats one and three, and play the snare on two and four.](docs/media/flutter-drills.png)

## Work with other tools

**Edit and print in MuseScore Studio.** Export MusicXML from 校谱 → 导出与备份. Keep an editable MSCZ project and save a MusicXML or MXL copy to compare with the recording in Beatroom. You can also import channel 10 MIDI drums and some Guitar Pro 7/8 `.gp` tracks. Expand complex repeats in your notation editor first. The exchange focuses on hits and timing, so page layout may change.

**Ask an external assistant to prepare a practice session.** Try “Find the two bars before the chorus. Let me hear the drums first, then play with the backing track.” Extract `beatroom-practice.zip` from Releases into your assistant's skills directory or point it to the [practice skill](skills/beatroom-practice/SKILL.md). The [local CLI](docs/cli.md) can open a bar or prepare a score review. You decide what to save on desktop.

**New in source**　[Practice clips](skills/beatroom-practice/references/practice.md) turn a range of bars into a separate MusicXML score at your chosen tempo. [Onset review](skills/beatroom-practice/references/review.md) locates hit differences by bar and beat in two datasets for the same recording. Both tools are newer than the v0.12.0 download.

[Reference scores](docs/cross-check.md) · [Printing](docs/printing.md) · [Compare songs](docs/evaluation.md) · [Benchmarking](docs/benchmark.md)

## Library and project

Save drafts and exit before upgrading. Keep the old folder and copy the entire `Library` next to `App` in the new installation. Coming from the web version? [Back up each song with its progress](docs/transfer.md) first. Windows x64 is the current desktop target. There are no public macOS or Android packages yet.

Flutter runs the practice interface. A local service starts with the desktop app and manages scores and songs. An optional engine handles separation and transcription. Most guides are in Chinese.

[Architecture diagrams](docs/architecture.md) · [Runtime and data](docs/runtime.md) · [Build from source](platforms/flutter/README.md) · [Changelog](CHANGELOG.md)

When reporting a problem, try to reproduce it in Night Ride and include the bar, beat, track and speed. Keep personal recordings, lyrics, backups and raw logs private. [Report security issues privately](SECURITY.md).

[Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Brand assets](docs/media.md) · [Credits](docs/attribution.md)
