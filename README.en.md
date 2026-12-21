# Beatroom

[简体中文](README.md) · **English**　｜　Windows x64 · [Apache-2.0](LICENSE)

**Learn drums with the songs you love.** Follow a moving drum score, loop the hard part, then mute the original drums and play along. Beatroom runs locally on Windows.

[**Download for Windows**](https://github.com/njueeRay/beatroom/releases/latest) · [Upgrade safely](docs/download.md) · [Guides](docs/index.md)

**Trying 0.98.0 Alpha?** A local assistant can flag hits worth replaying. Listen before you change the score. [Find the prerelease](https://github.com/njueeRay/beatroom/releases) and [copy your library](docs/download.md) first. For everyday practice, use the stable download above.

[![Night Ride. Follow the score, hear the drums alone, then play over the backing track. Open the video for sound.](docs/media/night-ride.webp)](docs/media/night-ride.mp4)

[**Watch with sound · 23 s**](docs/media/night-ride.mp4) · [Transcript](docs/demo.md) · [Listen to Night Ride](docs/media/night-ride.mp3)

**Upgrading the portable app?** Save and close the old app. Before first launch, copy the entire `Library` folder next to the new `App` folder. Keep your old copy. [Portable upgrade](docs/download.md) · [Web migration](docs/transfer.md)

**Using an assistant?** [Start with an empty library and print a score](skills/beatroom-practice/references/first.md) · [Practice skill](skills/beatroom-practice/SKILL.md) (Chinese). Check the bundled CLI first. Source features may be ahead of the latest release.

## Try a two-beat transition in Night Ride

Download the Windows x64 ZIP and `SHA256SUMS.txt` from the release page. [Verify the checksum](docs/download.md), extract the full archive and launch **`App/Beatroom.exe`**. The portable app is unsigned and the interface is in Chinese. The demo and 71 drills work offline without an analysis engine or AI assistant.

Open 《夜航》 (Night Ride). In 练习 → 选段循环, select **bar 4, beat 4 through bar 5, beat 1**. Click 设为循环 to include both beats. Set the speed to 75%, select 只听鼓 (drums only) and press Space.

| Count | Four | And | One | And |
| --- | --- | --- | --- | --- |
| Play | Snare | Snare | Kick and crash together | Hi-hat |

If you land late on “one,” isolate the kick with 练习 → 分层拆练 → 只练底鼓. Add your hands back in, switch to 去鼓伴奏 (backing track) and extend the loop by one bar on each side. Can you keep time through the change?

[Practice guide](docs/practice.md) · [Memorizing a groove](docs/memory.md) · [Support](SUPPORT.md)

## Bring your own music

```mermaid
flowchart TD
  demo["Night Ride"] --> practice["Loop and slow down"]
  audio["Recording"] --> draft["Local transcription"]
  draft --> practice
  draft --> check["Align and compare"]
  score["Optional score"] --> check
  check --> practice
  practice --> play["Play with backing"]
```

[Practice workflow](docs/product.md) · [Code architecture](docs/architecture.md)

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

**Practicing a difficult passage?** Starting with v0.13.0, the Windows package includes a [command to extract bars](docs/cli.md) as MusicXML at a chosen tempo. [Comparing individual hits](skills/beatroom-practice/references/review.md) across two datasets for the same recording requires the source tools.

[Reference scores](docs/cross-check.md) · [Printing](docs/printing.md) · [Compare songs](docs/evaluation.md) · [Benchmarking](docs/benchmark.md)

## Library and project

Windows x64 is the current desktop target. There are no public macOS or Android packages yet.

Flutter runs the practice interface. A local service starts with the desktop app and manages scores and songs. An optional engine handles separation and transcription. Most guides are in Chinese.

[Architecture diagrams](docs/architecture.md) · [Runtime and data](docs/runtime.md) · [Build from source](platforms/flutter/README.md) · [Changelog](CHANGELOG.md)

When reporting a problem, try to reproduce it in Night Ride and include the bar, beat, track and speed. Keep personal recordings, lyrics, backups and raw logs private. [Report security issues privately](SECURITY.md).

[Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Brand assets](docs/media.md) · [Credits](docs/attribution.md)
