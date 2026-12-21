'use strict';

// Flutter bundles only these local service dependencies.
const assets = {
  "CORE_FILES": [
    "bar-rules.js",
    "clip-settings.js",
    "clock-repair.js",
    "clock-review.js",
    "limits.js",
    "listen-checks.js",
    "regroup.js",
    "score-time.js",
    "voices.js"
  ],
  "SCRIPT_FILES": [
    "analyze-song.ps1",
    "attack-review.cjs",
    "beatroom.cjs",
    "playback.cjs",
    "lyrics-pack.cjs",
    "hit-patch.cjs",
    "evidence.cjs",
    "sections.cjs",
    "coach.cjs",
    "jobs.cjs",
    "audit-worker.cjs",
    "history.cjs",
    "diagnose.cjs",
    "align-score.cjs",
    "batch-audit.cjs",
    "match-scores.cjs",
    "exercise.cjs",
    "lyrics.cjs",
    "build-timeline.py",
    "catalog.cjs",
    "demo.cjs",
    "desktop-host.cjs",
    "diagnostics.cjs",
    "drum-evidence.cjs",
    "evaluate.cjs",
    "evaluate-set.cjs",
    "first-onset.py",
    "gp-reader.cjs",
    "practice-clip.cjs",
    "practice-edits.cjs",
    "practice-import.cjs",
    "practice-server.cjs",
    "practice-waveform.cjs",
    "reanalysis.cjs",
    "reference-worker.cjs",
    "reference.cjs",
    "revisions.cjs",
    "score-align.cjs",
    "score-export.cjs",
    "score-guide.cjs",
    "score-reader.cjs",
    "song-review.cjs",
    "transfer.cjs"
  ]
};
for (const files of Object.values(assets)) Object.freeze(files);
module.exports = Object.freeze(assets);
