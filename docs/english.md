# Beatroom · Local drum practice

[中文](../README.md) · [Listen to Night Ride](media/night-ride.mp3) · [Practice walkthrough](practice.md)

Play two snare hits at the end of bar 4. Land the kick and crash together on beat one of bar 5. Beatroom lets you loop those two beats, hear the drum part, then play with the backing track.

## Windows desktop

[Download v0.10.0 for Windows x64](https://github.com/njueeRay/beatroom/releases/tag/v0.10.0). Compare the SHA-256 of `Beatroom-v0.10.0-windows-x64.zip` with `SHA256SUMS.txt`. Extract the entire archive to a new writable NTFS directory. The executable is unsigned. The interface is in Chinese. Night Ride and 71 drills work offline. Analyzing your own recordings requires [separate tools and models](analysis.md).

1. Double-click **`App/Beatroom.exe`** and open **夜航** (Night Ride).
2. Choose **练习** → **选段循环**. Start at bar 4, beat 4 and end at bar 5, beat 1 inclusive. Click **设为循环**.
3. Select **75%** and **只听鼓** (drums only). Press Space. Count “four and one and” and switch to **去鼓伴奏** (backing track) when ready.

![Flutter desktop practice with Night Ride](media/flutter-practice.png)

To upgrade a portable Flutter installation, save edits and quit the old app. Copy the whole **Library** folder next to **App** before first launch. Keep the old installation intact for rollback. When migrating from a browser, export full song backups including progress, then restore them in the desktop library.

## Legacy web edition

The following instructions and browser storage notes apply to the web edition.

**Windows x64** — [Download v0.8.0](https://github.com/njueeRay/beatroom/releases/tag/v0.8.0). Compare the SHA-256 of `Beatroom-v0.8.0-windows-x64.zip` with `SHA256SUMS.txt`. Extract all files to a new writable local NTFS folder. Double-click **Beatroom.cmd** and keep the terminal open. The player opens at `http://127.0.0.1:8793/`. Use desktop Chrome or Edge. The launcher is unsigned.

**From source** — With Node.js 22 and desktop Chrome, run this in the project root and open `http://127.0.0.1:8791/`.

```sh
node scripts/practice-server.cjs
```

1. On first launch, click **试练过门** on the home page. This selects 11.25–12.75 seconds of Night Ride at 75% speed (60 BPM) and keeps the current track.
2. Press Play at the bottom. Count “four and one and.” Play two snare hits, land the crash with the kick, then return to the hi-hat. Switch to **去鼓伴奏** to play with the backing track. Click **循环重来** to restart the loop.
3. For a related drill, choose **练习** → **拆练动作** → **练这个动作**. Click **回到原曲** to return to the selection.

Click **练习** again to hide the tools. The numbered buttons below the score jump to the start of each bar. Jumping outside the loop turns it off. With no loop active, **本节重来** restarts the current bar.

If the home page shows **上次练习** (last session), open Night Ride first. The **试练过门** shortcut above its score appears when no loop is active and bars 4 and 5 both have four beats. For other songs, select a bar and choose **练习** → **选段保存** → **过门接首拍**. Save edits and press Ctrl+C in the terminal to stop the server.

![Two highlighted beats in the local demo](media/practice.png)

## Compare the download and development versions

| Feature | Windows v0.8.0 | Development version |
| --- | --- | --- |
| Offline demo, drills, song backups, editing and revision history | Included | Included |
| PDF, MIDI and MusicXML after saving | Included | Also includes [print layout controls](printing.md) |
| Four-step practice route and [reference score review](cross-check.md) | Unavailable | Available for testing |
| Read-only recovery when the current score is damaged | Keep the original directory and restore a full backup | Preview a valid revision and save a copy with all three tracks |

The public download targets Windows x64. A narrow browser screenshot shows the web layout. Android and macOS builds have no public download here.

In the development version, open **练习** → **把这句接回原歌** to hear the original drums, practice the limbs, add neighboring beats and return without the score. This browser stores your self-assessment. No microphone is used.

## Find a drill

Choose **基本功** (Drills) to browse 63 exercises by category or practice problem. Search for “PAS #16” or “加花 通鼓” (tom fills). Follow the hand and foot prompts. **单鼓试听** previews one sound and stops the exercise. **回到原曲** takes you back to your song. The practice and score panels sit beside the score on wide screens and below it on narrow screens. Press Esc to close them.

## Play from memory

Open **练习** → **背谱练习** → **找规律** and listen to beat four of bars 4 and 8. The snare pair becomes a tom pair. **简化谱** thins the part for practice. Under **试着背**, choose **隐谱** to play without notation. Tap **看这一节** to reveal just the current bar. Your saved score and exports stay intact.

## Bring your own music

Separating audio and transcribing a WAV or MP3 require a [separate Windows setup](analysis.md). Open **校谱** (Score tools) → **审校鼓谱** to compare the generated score with the recording. Use **编辑谱面** to correct hits and **歌词与提示** to add cues. Save your changes, then use **校谱** → **导出** for PDF, MIDI or MusicXML. The player counts completed loops. It does not grade your performance.

Before upgrading, save edits and export full backups with progress. Close old tabs and stop the old server. Extract to a separate directory and restore a copy. Keep the old folder for rollback. The two ports use separate browser storage.

Named phrases and bookmarks live in your browser. Include them in a [song backup](transfer.md) before moving devices. Keep the server on loopback and keep recordings, lyrics and backups out of public issues.

[Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md) · [Dependencies](attribution.md) · [Apache License 2.0](../LICENSE)
