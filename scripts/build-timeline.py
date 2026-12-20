"""Generate a measure timeline from individually timed beat and downbeat observations."""
import argparse
from bisect import bisect_left, bisect_right
import json
import math
import os
from pathlib import Path
import statistics
import subprocess
import sys
from tempfile import NamedTemporaryFile


DEFAULT_RUNTIME = Path(__file__).resolve().parents[1] / ".local/runtime"
DEFAULT_CHECKPOINT = Path(os.environ.get("BEATROOM_RUNTIME") or DEFAULT_RUNTIME) / "models/beat-this/small0.ckpt"


def read_annotations(path):
    beats = []
    downbeats = []
    for number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        fields = line.split()
        if len(fields) != 2:
            raise ValueError(f"{path}:{number} 应包含秒数与拍序号")
        second, beat_number = float(fields[0]), int(fields[1])
        if not math.isfinite(second) or second < 0 or beat_number < 1:
            raise ValueError(f"{path}:{number} 的时间或拍序号无效")
        beats.append(second)
        if beat_number == 1:
            downbeats.append(second)
    return beats, downbeats


def build_timeline(duration, source, beats, downbeats):
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("音频时长必须为正数")

    beats = sorted(set(round(float(time), 6) for time in beats if 0 <= time < duration))
    downbeats = sorted(set(round(float(time), 6) for time in downbeats if 0 <= time < duration))
    beats = [time for time in beats if time < duration]
    downbeats = [time for time in downbeats if time < duration]
    if not beats or not downbeats:
        raise ValueError("未找到可用的拍点或小节首拍，请提供带拍号位序的标注")

    # The model produces a downbeat as a subset of its beat events. Preserve a
    # manual downbeat if it was supplied independently of the ordinary beats.
    beats = sorted(set(beats).union(downbeats))
    boundaries = [*downbeats, duration]
    beat_indices = [bisect_left(beats, boundary) for boundary in boundaries]
    beats_per_bar = [beats[start:end] for start, end in zip(beat_indices, beat_indices[1:])]
    complete_measures = [len(bar_beats) for bar_beats in beats_per_bar[:-1]]
    usual_meter = statistics.mode(complete_measures) if complete_measures else 4
    bars = []

    if downbeats[0] > 0:
        bars.append(make_bar(0, 0.0, downbeats[0], beats[:beat_indices[0]], usual_meter))
    for index, (start, end) in enumerate(zip(boundaries, boundaries[1:])):
        # The final measure may be a truncated recording segment. Only an
        # observed following downbeat defines the previous bar's beat count.
        meter = complete_measures[index] if index < len(complete_measures) else usual_meter
        bars.append(make_bar(index + 1, start, end, beats_per_bar[index], meter))

    return {
        "schemaVersion": 1,
        "durationSeconds": duration,
        "source": source,
        "bars": bars,
        "beats": beats,
    }


def make_bar(number, start, end, beats, numerator):
    return {
        "number": number,
        "start": start,
        "end": end,
        "beats": beats,
        "timeSignature": f"{numerator}/4",
    }


def match_onsets(reference, detected, window=0.05):
    """Maximize pairs, then minimize total absolute offset within the inclusive window."""
    if not math.isfinite(window) or window < 0:
        raise ValueError('Invalid matching tolerance.')
    if any(not math.isfinite(t) for seq in (reference, detected) for t in seq):
        raise ValueError('Invalid onset.')
    # Crossing pairs can always be uncrossed without increasing absolute cost.
    # A prefix tree over detections stores the best increasing chain ending
    # before a given index. Only candidate pairs inside the window need space.
    left = sorted(range(len(reference)), key=reference.__getitem__)
    right = sorted(range(len(detected)), key=detected.__getitem__)
    # Use the same inclusive integer window as score-guide.cjs. Round
    # each endpoint independently and retain raw seconds for the report.
    def micros(seconds):
        return math.floor(seconds * 1_000_000 + .5)

    radius = micros(window)
    times = [micros(detected[j]) for j in right]
    # Most same-drum hits have only one possible partner. A monotone
    # sweep avoids the tree unless a hit could match multiple neighbours.
    pairs = []
    j = 0
    for index, i in enumerate(left):
        t = micros(reference[i])
        while j < len(times) and times[j] < t - radius:
            j += 1
        if j == len(times):
            break
        if times[j] > t + radius:
            continue
        if pairs and pairs[-1][1] == j:
            # The previous reference competes for this detection too.
            # Reconsider it, but keep the independent prefix.
            index, _ = pairs.pop()
            break
        if j + 1 < len(times) and times[j + 1] <= t + radius:
            break
        pairs.append((index, j))
    else:
        index = len(left)

    prefix = [(left[k], right[j]) for k, j in reversed(pairs)]
    if index == len(left) or j == len(times):
        return _onset_report(reference, detected, window, prefix)

    # Earlier detections cannot match the remaining references.
    left, right, times = left[index:], right[j:], times[j:]
    tree = [0] * (len(times) + 1)
    scores = [(0, 0.)]
    links = [None]

    def best(end):
        result = 0
        while end:
            if scores[tree[end]] > scores[result]:
                result = tree[end]
            end -= end & -end
        return result

    for i in left:
        t = micros(reference[i])
        lo = bisect_left(times, t - radius)
        hi = bisect_right(times, t + radius)
        # Descending updates cannot extend a chain using the same reference twice.
        for j in range(hi - 1, lo - 1, -1):
            prev = best(j)
            count, cost = scores[prev]
            offset = abs(detected[right[j]] - reference[i])
            pos = len(scores)
            scores.append((count + 1, cost - offset))
            links.append((prev, i, right[j]))
            k = j + 1
            while k < len(tree):
                if scores[pos] > scores[tree[k]]:
                    tree[k] = pos
                k += k & -k
    pos = best(len(times))
    pairs = []
    while pos:
        pos, i, j = links[pos]
        pairs.append((i, j))
    pairs.extend(prefix)
    return _onset_report(reference, detected, window, pairs)


def _onset_report(reference, detected, window, pairs):
    used_left, used_right, errors = set(), set(), []
    for i, j in pairs:
        used_left.add(i)
        used_right.add(j)
        errors.append(abs(reference[i] - detected[j]))
    n, a, b = len(errors), len(reference), len(detected)
    return dict(matches=n, missed=[v for i, v in enumerate(reference) if i not in used_left],
                extra=[v for i, v in enumerate(detected) if i not in used_right],
                reference=a, detected=b, toleranceMs=window * 1000,
                precision=n / b if b else None, recall=n / a if a else None,
                f1=2 * n / (a + b) if a + b else None,
                meanAbsMs=round(1000 * sum(errors) / len(errors), 2) if errors else None,
                maxAbsMs=round(1000 * max(errors), 2) if errors else None)


def compare_onsets(reference, detected, tolerance=0.07):
    """Preserve the command-line report format while sharing the benchmark policy."""
    stats = match_onsets(reference, detected, tolerance)
    return {
        "reference": stats["reference"],
        "detected": stats["detected"],
        "matched": stats["matches"],
        "f1": round(stats["f1"], 4) if stats["f1"] is not None else None,
        "meanAbsoluteErrorMilliseconds": round(stats["meanAbsMs"], 1) if stats["matches"] else None,
    }


def get_duration(audio):
    process = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", str(audio)],
        check=True,
        text=True,
        capture_output=True,
    )
    return float(process.stdout.strip())


def infer_beats(audio, checkpoint, threads):
    if not checkpoint.is_file():
        raise ValueError(f"未找到 Beat This 模型文件：{checkpoint}")
    import torch
    from beat_this.inference import File2Beats

    torch.set_num_threads(threads)
    detect = File2Beats(checkpoint_path=str(checkpoint), device="cpu", dbn=False)
    beats, downbeats = detect(str(audio))
    return beats, downbeats


def write_timeline(path, timeline):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, suffix=".tmp", delete=False
    ) as temporary:
        temporary_path = Path(temporary.name)
        try:
            json.dump(timeline, temporary, indent=2, ensure_ascii=False, allow_nan=False)
            temporary.write("\n")
        except Exception:
            temporary.close()
            temporary_path.unlink(missing_ok=True)
            raise
    try:
        temporary_path.replace(path)
    finally:
        temporary_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audio", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    origin = parser.add_mutually_exclusive_group()
    origin.add_argument("--checkpoint", type=Path)
    origin.add_argument("--annotations", type=Path, help="使用实际人工逐拍标注")
    parser.add_argument("--reference", type=Path, help="以独立拍点标注计算误差")
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()
    if args.threads < 1:
        parser.error("--threads 必须至少为 1")
    try:
        duration = get_duration(args.audio)
        if args.annotations:
            source = "manual-beat-annotations"
            beats, downbeats = read_annotations(args.annotations)
        else:
            checkpoint = args.checkpoint or DEFAULT_CHECKPOINT
            source = f"beat-this:{checkpoint.stem}"
            beats, downbeats = infer_beats(args.audio, checkpoint, args.threads)
        timeline = build_timeline(duration, source, beats, downbeats)
        summary = {
            "source": source,
            "beats": len(timeline["beats"]),
            "bars": len(timeline["bars"]),
            "output": str(args.output),
        }
        if args.reference:
            reference_beats, reference_downbeats = read_annotations(args.reference)
            summary["referenceComparison"] = {
                "toleranceMilliseconds": 70,
                "beats": compare_onsets(reference_beats, timeline["beats"]),
                "downbeats": compare_onsets(
                    reference_downbeats,
                    [bar["start"] for bar in timeline["bars"] if bar["number"] > 0],
                ),
            }
        write_timeline(args.output, timeline)
        print(json.dumps(summary, ensure_ascii=False))
    except (ImportError, OSError, ValueError, subprocess.CalledProcessError, RuntimeError) as error:
        print(f"生成时间轴失败：{error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
