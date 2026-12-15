# Beatroom · Local drum practice

[中文](../README.md) · [Listen to Night Ride](media/night-ride.mp3) · [Practice walkthrough](practice.md)

Beatroom lets you loop a difficult transition, hear the drum part, then play with the backing track. The interface is in Chinese. The project uses the [Apache License 2.0](../LICENSE). See [credits](attribution.md) for third-party components.

**Check before downloading.** The portable app includes the demo, exercises and backup restore. Analyzing your own recording requires [separate tools](analysis.md). The development screenshots can differ from the [published version](../CHANGELOG.md).

## Try it without a model

**Windows x64** — [Download the release](https://github.com/njueeRay/beatroom/releases) ending in `windows-x64.zip`. Compare its SHA-256 with SHA256SUMS.txt. Extract all files to a new writable local NTFS folder. Double-click **Beatroom.cmd** and keep the terminal open. The player opens at `http://127.0.0.1:8793/`. Node.js is included. Use desktop Chrome or Edge. The launcher is unsigned.

**From source** — With Node.js 22 and desktop Chrome, run this in the project root and open `http://127.0.0.1:8791/`.

```sh
node scripts/practice-server.cjs
```

1. Click **打开示范曲** to generate the eight-bar demo and its score locally.
2. Click **试练过门** above the score. This selects the last beat of bar 4 and the first beat of bar 5 at 75% speed (60 BPM). It keeps your current track. Press Play at the bottom to start.
3. Count “four and one and.” Play two snare hits, land the crash with the kick, then return to the hi-hat. The loop covers 11.25–12.75 seconds of the original recording. Click **循环重来** to start it again.
4. Open **练习** (Practice) at the top right. Choose **跟练与提速** → **听一次** to hear the part. Use **我来打** to try it with the backing track. Under **拆练动作**, click **练这个动作** for a related drill. **回到原曲** returns to your position.

Click **练习** again to hide the tools. The numbered buttons below the score jump to the start of each bar. Jumping outside the loop turns it off. With no loop active, **本节重来** restarts the current bar.

The shortcut **试练过门** only appears in the demo when no loop is active and bars 4 and 5 both have four beats. On any song, select a bar and choose **练习** → **选段保存** → **过门接首拍** to practice the transition. Use **曲库** to return to the library. Press Ctrl+C in the terminal to stop the server.

![Two highlighted beats in the local demo](media/practice.png)

## Read and replay a phrase

Use **显示与分声部** (sliders above the score) to change staff size or request up to four bars per line. Zoom and playback speed are independent. Choose **鼓朝下、镲朝上** for separate drum and cymbal rhythms. Under **练习**, open **把这句接回原歌** to hear the original drums, practice the limbs, add neighboring beats and return without the score. Save one self-assessment in this browser. No microphone is used.

## Find a drill

Choose **基本功** (Drills) to browse 63 exercises by category or practice problem. Search for “PAS #16” or “加花 通鼓” (tom fills). Follow the hand and foot prompts. **单鼓试听** previews one sound and stops the exercise. **回到原曲** takes you back to your song. The practice and score panels sit beside the score on wide screens and below it on narrow screens. Press Esc to close them.

## Play from memory

Open **练习** → **背谱练习** → **找规律** and listen to beat four of bars 4 and 8. The snare pair becomes a tom pair. **简化谱** thins the part for practice. Under **试着背**, choose **隐谱** to play without notation. Tap **看这一节** to reveal just the current bar. Your saved score and exports stay intact.

## Bring your own music

Separating audio and transcribing a WAV or MP3 require a [separate Windows setup](analysis.md). Open **校谱** (Score tools) → **审校鼓谱** to compare the generated score with the recording. Use **编辑谱面** to correct hits and **歌词与提示** to add cues. Save your changes, then use **校谱** → **导出** for PDF, MIDI or MusicXML. The player counts completed loops. It does not grade your performance.

Before upgrading, save edits and export full backups with progress. Close old tabs and stop the old server. Extract to a separate directory and restore a copy. Keep the old folder for rollback. The two ports use separate browser storage.

Named phrases and bookmarks live in your browser. Include them in a [song backup](transfer.md) before moving devices. Keep the server on loopback and keep recordings, lyrics and backups out of public issues.

[Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md) · [Dependencies](attribution.md)
