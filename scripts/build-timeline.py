"""Generate a measure timeline from individually timed beat and downbeat observations."""
import argparse
from bisect import bisect_left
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


def compare_onsets(reference, detected, tolerance=0.07):
    reference, detected = sorted(reference), sorted(detected)
    index_reference = index_detected = 0
    errors = []
    while index_reference < len(reference) and index_detected < len(detected):
        offset = detected[index_detected] - reference[index_reference]
        if offset < -tolerance:
            index_detected += 1
        elif offset > tolerance:
            index_reference += 1
        else:
            errors.append(abs(offset))
            index_reference += 1
            index_detected += 1
    matched = len(errors)
    return {
        "reference": len(reference),
        "detected": len(detected),
        "matched": matched,
        "f1": round(2 * matched / (len(reference) + len(detected)), 4)
        if reference or detected else None,
        "meanAbsoluteErrorMilliseconds": round(statistics.mean(errors) * 1000, 1)
        if matched else None,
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
