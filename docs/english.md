# Beatroom · Local drum practice

[中文](../README.md) · [Listen to Night Ride](media/night-ride.mp3) · [Practice walkthrough](practice.md)

Beatroom lets you loop a difficult transition, hear the drum part, then play with the backing track. The interface is in Chinese. This is a source preview with no project license selected.

## Try it without a model

From the project root, use Node.js 22.14.0 and desktop Chrome.

```sh
node scripts/practice-server.cjs
```

1. Open `http://127.0.0.1:8791/` on the same computer. Click **打开示范曲** and press Play. The eight-bar track and its score are generated together on your computer.
2. Click bar 4, then **选段保存** → **过门接首拍**. The loop runs from 11.25 to 12.75 seconds. Count “four and one and.” Play two snare hits, land the crash with the kick, then return to the hi-hat.
3. Choose **跟练与提速** → **听一次** to hear the part. Use **我来打** to try it with the backing track. At 75%, the demo runs at 60 BPM.
4. **拆练动作** opens a related drill. **回到原曲** returns to your position. Use Ctrl+C in the terminal to stop the server.

![Two highlighted beats in the local demo](media/practice.png)

## Play from memory

Open **背谱练习** → **找规律** and listen to beat four of bars 4 and 8. The snare pair becomes a tom pair. **简化谱** thins the part for practice. Under **试着背**, choose **隐谱** to play without notation. Tap **看这一节** to reveal just the current bar. Your saved score and exports stay intact.

## Bring your own music

Separating audio and transcribing a WAV or MP3 require a [separate Windows setup](analysis.md). Check the generated score against the recording before exporting PDF, MIDI or MusicXML. The player counts completed loops. It does not grade your performance.

Named phrases and bookmarks live in your browser. Include them in a [song backup](transfer.md) before moving devices. Keep the server on loopback and keep recordings, lyrics and backups out of public issues.

[Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md) · [Dependencies](attribution.md)
