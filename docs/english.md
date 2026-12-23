# Your first practice session on Windows

[Choose a download](https://github.com/njueeRay/beatroom/releases) · [69-second lesson](media/night-ride-lesson.mp4) · [中文版](download.md)

## Start without an account or an engine

Choose **Windows x64**. The portable app has a Chinese interface. Download the Windows ZIP and SHA256SUMS.txt from the same release. The source archive does not contain the app. The Windows executable is unsigned. Run `Get-FileHash .\Beatroom-v0.99.0-windows-x64.zip` in PowerShell for Beta, or substitute your file name. Compare the full hash against the matching line before extracting.

Extract the whole folder to a writable location. Open `App/Beatroom.exe`. Keep the other files beside it. If you already have songs, close both versions and copy the entire old `Library` next to the new `App` **before first launch**. Reopen a saved practice position, check the lyrics and switch tracks. To roll back, close the new app and open the old copy. Edits made in the new library stay there.

| What you want to do | Where to click |
| --- | --- |
| Start the built-in demo | 我的曲库 → 试练示范曲 or 夜航 |
| Practice a rudiment | 基本功 → 入门 |
| Switch between notation and grid | 五线谱 / 节奏格 |
| Listen to the recording, drums, or backing | 原曲 / 只听鼓 / 去鼓伴奏 |
| Repeat a short passage | 练习 → 选段循环 |

In Night Ride, loop bar 4 beat 4 through bar 5 beat 1. Both beats are included. At 75% speed, count **four, and, one, and**. Play snare twice, kick and crash together, then hi-hat. Return to 100% and try the backing track.

## Bring your own song

The demo and rudiments work offline. For new recordings in Beta, prepare 64-bit Python 3.10–3.12, Git, PowerShell 7, FFmpeg and FFprobe on PATH. Restart Beatroom. In 我的曲库, expand the local analysis check and choose 设置分析引擎. Review [sources and terms](analysis.md), allow at least 6 GiB of free space and confirm the downloads. Audio processing runs locally on the CPU. Restart after setup and run the short audio check before choosing 导入歌曲 and an MP3 or WAV.

If setup fails, the demo still works. Check the tool names and free space first. Keep custom engine settings intact. Stable 0.13.0 and Alpha 0.98.0 use [manual setup](analysis.md).

## Check the score before practicing

Play the drums alone. Does the first beat still land on **one** after a fill? Compare the same recording and arrangement before changing a bar. For MIDI, check channel 10 and listen to any other possible drum tracks separately. A score can have correct beat times and still put the bar line in the wrong place.

For printing, open the exported MusicXML in MuseScore Studio, check the drum part and page breaks, then export PDF. After editing, export MusicXML again and review the alignment in Beatroom before accepting changes.

An external assistant is optional. Give it the matching `beatroom-practice.zip` and ask it to create a separate Night Ride lesson with `learn-demo`. Review proposed changes before authorizing any write to your songs. For help, share the app version and the step that failed, without private recordings or local paths. [Support](../SUPPORT.md)
