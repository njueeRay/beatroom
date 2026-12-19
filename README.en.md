# Beatroom

[简体中文](README.md) · **English**　｜　[Windows x64 · v0.12.0](https://github.com/njueeRay/beatroom/releases/latest) · [Listen to Night Ride](docs/media/night-ride.mp3) · [Apache-2.0](LICENSE)

![Beatroom. A four-beat groove with eighth notes on the hi-hat, kick on one and three, snare on two and four. The orange playhead lands on beat two.](docs/media/beatroom-stage.svg)

**Get those two beats right. Then play the whole song.** Beatroom is an open-source desktop practice room for drummers. Follow the moving score, slow down a tricky transition and switch to the drumless backing track when you’re ready to take over.

## Start with two beats

Download the Windows x64 ZIP and `SHA256SUMS.txt`. [Verify the checksum](docs/download.md), extract the entire archive to a new writable folder, launch **`App/Beatroom.exe`** and open **夜航** (Night Ride). The executable is unsigned and the interface is in Chinese. The demo and all 71 drills work offline.

1. **Loop the transition.** Choose 练习 → 选段循环. Start at bar 4, beat 4 and end at bar 5, beat 1. Click 设为循环. The last beat plays in full.
2. **Listen for the landing.** Select 75% and 只听鼓 (drums only). Press Space. Count “four, and, one, and.” Play two snare hits, land the kick and crash together on one, then tap the hi-hat.
3. **Take over.** Switch to 去鼓伴奏 (drumless backing). If the downbeat comes late, try 练习 → 分层拆练 → 只练底鼓 (kick only) before bringing your hands back in.

![Night Ride at 75% speed with the last beat of bar 4 highlighted in orange](docs/media/flutter-practice.png)

## Bring your own song

```mermaid
flowchart LR
  A["WAV / MP3"] --> B["Separate and transcribe locally"]
  B --> C["Listen and follow the score"]
  C --> D["Loop at a slower tempo"]
  D --> E["Play with the backing track"]
  E -->|Repeat| D
  C -->|Check a hit| F["Edit and save"]
  F --> C
  F --> G["PDF · MIDI · MusicXML"]
```

| Goal | How to get there |
| --- | --- |
| Find the chorus | Import LRC lyrics. Jump to a line in 练习 → 定位 → 歌词与提示 and bookmark the passage. |
| Coordinate hands and feet | Switch between grid and staff, check sticking and loop by beat. |
| Correct a hit | Compare the recorded drums with the score in 校谱. Press Ctrl+E to edit and Ctrl+S to save. |
| Take your work with you | Open 校谱 → 导出与备份 to export PDF, MIDI or MusicXML, or back up a song with your progress. |

Analyzing your recordings requires [separate tools and models](docs/analysis.md). The local CPU processes one song at a time, up to 300 MiB per file. Use audio you have permission to practice with. Quiet hits, drum assignments and bar lines may need [a second listen](docs/benchmark.md). Night Ride uses the same arrangement for audio and notation, so it cannot measure transcription quality. Loop counts track playback. Beatroom does not record or grade your playing.

## Learn to read a groove

Try 基本功 → 常用节奏 → 基础节奏型 03. Play eight even hi-hat taps with your right hand. Add the kick on “one and” and “three and,” then the snare on two and four. Switch from grid to staff without losing your place. Focus the practice area and use the arrow keys to step through the pattern or Space to play and pause.

![Drill 03 with kick doubles on beats one and three](docs/media/flutter-drills.png)

Search by PAS number, 手脚不协调 (coordination) or 加花 通鼓 (tom fills).

## Work with MuseScore Studio

**Available in v0.12.0** · Export MusicXML from Beatroom. Open it in MuseScore Studio to edit notation, lay out pages and print. Keep an editable MSCZ project.

**Import and align** · Export your changes as MusicXML or MXL. Open the same recording in Beatroom and choose 校谱 → 导入乐谱并对齐. Select the drum part and match automatically or anchor it to the current bar. Expand a bar, compare the drum stem, current score and selected changes, then move individual strokes to an undoable draft. Channel 10 MIDI drum tracks also work.

[Local CLI guide (Chinese)](docs/cli.md) · Locate a bar or prepare a review package from a reference score. Saving stays in the desktop app.

Use 校谱 → 谱面版本 to name a score or draft. Restoring a snapshot creates a draft. Song backups can include named snapshots by explicit opt-in. Use 校谱 → 复核与识别 → 找参考谱 to copy a search query and compare duration and tempo. MIDI import offers a combined kit for split tracks. MusicXML supports simple repeats and first and second endings. Beatroom also reads a subset of Guitar Pro 7/8 .gp drum tracks. Expand repeats and export MusicXML for complex scores.

Repeated sections can have identical rhythms. Check the lyrics before accepting a match. The exchange focuses on hits and timing. Page breaks and layout may change.

## Practice with an assistant

Try “Find the two bars before the chorus and help me practice with the backing track.” The [Beatroom practice skill](skills/beatroom-practice/SKILL.md) covers sourcing, import, rehearsal, score exchange and review. Extract beatroom-practice.zip from Releases into your assistant’s skills directory, keeping the folder and references together, or point your assistant to the source entry. The guides are in Chinese.

## Desktop architecture

Flutter is the only client. The desktop app starts and stops its own local service. The former browser client remains available in the [v0.10.0 source archive](https://github.com/njueeRay/beatroom/releases/tag/v0.10.0).

```mermaid
flowchart TB
  UI["Flutter · Library, practice and editing"] <--> Host["Win32 · Window, files and audio"]
  UI <-->|Loopback API| Service["Node.js · Managed by the app"]
  Service <--> Data["Local library · Tracks, beats and revisions"]
  Service --> Engine["Optional separation and transcription engine"]
  Engine --> Data
  UI --> Paper["A4 printing"]
  Service --> Score["MIDI / MusicXML"]
```

[Architecture](docs/architecture.md) · [Runtime and data](docs/runtime.md) · [Build Flutter from source](platforms/flutter/README.md) · [Changelog](CHANGELOG.md)

## Upgrades and migration

Save drafts, exit the old version and keep the original folder. Copy the entire Library folder next to App in the new installation. Web users should [back up songs with progress](docs/transfer.md) before restoring them on desktop. Browser progress does not migrate automatically. See [upgrades and rollback](docs/download.md). There are no public Android or macOS packages yet.

Practice guides in Chinese · [Practice](docs/practice.md) · [Memory](docs/memory.md) · [Review](docs/review.md) · [Reference scores](docs/cross-check.md) · [Printing](docs/printing.md)

## Help improve Beatroom

If you can reproduce a problem with Night Ride, include the bar, beat, track and speed. Feature changes reach main through pull requests. Keep personal recordings, lyrics, backups and raw logs private. [Report security issues privately](SECURITY.md).

[Support](SUPPORT.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Brand assets](docs/media.md) · [Credits](docs/attribution.md)
