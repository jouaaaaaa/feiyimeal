"""Build Longlong's Mandarin voice pack locally. See docs/mascot.md."""
import argparse
from contextlib import nullcontext
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data/mascot-voice.json"
AUDIO = ROOT / "web/assets/voice"
MODULE = ROOT / "web/mascot-voice.js"
CHECKSUMS = ROOT / "data/mascot-voice.sha256"
RELEASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1"
MODEL = "kokoro-v1.1-zh.fp16.onnx"
VOICES = "voices-v1.1-zh.bin"
WEIGHTS = {
    MODEL: "a628ea5d6fbde96d1a85f691a6a00847829937f9e488021ba2c5359bc6ea08b5",
    VOICES: "14cb6186c99e4f6016871405f62046c5df863ae27465cbdc4ee08be7dd703acd",
}


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def ensure_model(cache):
    cache.mkdir(parents=True, exist_ok=True)
    for name, expected in WEIGHTS.items():
        dest = cache / name
        if not dest.exists():
            tmp = dest.with_suffix(".part")
            with urlopen(f"{RELEASE}/{name}", timeout=90) as response, tmp.open("wb") as out:
                while chunk := response.read(1024 * 1024):
                    out.write(chunk)
            if digest(tmp) != expected:
                raise ValueError(f"Unexpected download: {name}")
            tmp.replace(dest)
        elif digest(dest) != expected:
            raise ValueError(f"Unexpected weights: {name}")


def synthesizer(cache):
    import numpy as np
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    from misaki import zh

    ensure_model(cache)
    options = ort.SessionOptions()
    options.log_severity_level = 3
    options.intra_op_num_threads = 4
    session = ort.InferenceSession(str(cache / MODEL), sess_options=options, providers=["CPUExecutionProvider"])
    tts = Kokoro.from_session(session, str(cache / VOICES))
    g2p = zh.ZHG2P(version="1.1")
    # A single blended style across both forms. Only the delivery varies by action.
    style = sum(tts.get_voice_style(name) * weight for name, weight in (
        ("zf_093", .45), ("zf_001", .30), ("zf_088", .15), ("zf_017", .10)))

    def render(key, text, dest):
        group = key.split("-")[0]
        spoken = text.replace("嗨~", "嗨，").replace("~", "！").replace("✦", "！")
        phones, _ = g2p(spoken)
        # 转一圈 (zhuàn) and 小小只 (zhī) need the rotation/counter readings.
        phones = phones.replace("ㄓ万3/ㄧ4ㄑ元1", "ㄓ万4/ㄧ4ㄑ元1").replace("ㄒ要3/ㄓ十3", "ㄒ要3/ㄓ十1")
        if "❓" in phones:
            raise ValueError(f"Unknown pronunciation: {text}")
        speed = {"chapter": 1.04, "runTired": .96, "motionOff": .98, "hop": 1.12,
                 "morphFail": 1.0, "poke": 1.08}.get(group, 1.06)
        samples, sr = tts.create(phones, voice=style, speed=speed, is_phonemes=True,
                                 sentence_pause=.16, clause_pause=.07)
        if not np.isfinite(samples).all() or not .55 < len(samples) / sr < 10 or np.max(abs(samples)) < .02:
            raise ValueError(f"Check synthesis: {key}")
        # A short pentatonic bell response leaves the consonants unobscured.
        notes = {"morphFairy": (76, 79, 83), "morphChibi": (83, 79, 76),
                 "spin": (74, 79, 81, 79), "hop": (76, 81), "runGo": (74, 76, 79)}.get(group)
        if notes:
            t = np.arange(round(.23 * sr)) / sr
            offset = len(samples) - round(.07 * sr)
            samples = np.pad(samples, (0, round(.45 * sr)))
            for i, note in enumerate(notes):
                start = offset + round(i * .075 * sr)
                phase = 2 * np.pi * 440 * 2 ** ((note - 69) / 12) * t
                envelope = np.minimum(1, t * 160) * np.exp(-24 * t)
                samples[start:start + len(t)] += .037 * envelope * (np.sin(phase) + .18 * np.sin(2.01 * phase))
        subprocess.run([
            "ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", "1", "-i", "-",
            "-af", "highpass=f=85,loudnorm=I=-18:TP=-2:LRA=7,apad=pad_dur=0.08",
            "-ar", "44100", "-ac", "1", "-codec:a", "libmp3lame", "-b:a", "96k", str(dest),
        ], input=samples.astype("<f4").tobytes(), check=True)
    return render


def build():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / "runtime/mascot-tts")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Verify a release without loading the TTS model")
    mode.add_argument("--all", action="store_true", help="Regenerate even unchanged lines")
    args = parser.parse_args()
    lines = json.loads(SOURCE.read_text(encoding="utf-8"))
    if not lines or any(not re.fullmatch("[a-zA-Z0-9-]+", key) or not text.strip() for key, text in lines.items()):
        raise ValueError("Invalid voice line")
    prefix = "// Generated by tools/build_mascot_voice.py\nexport default "
    previous = {}
    if MODULE.exists() and not args.all:
        previous = json.loads(MODULE.read_text(encoding="utf-8").removeprefix(prefix).removesuffix(";\n"))
    render = None
    pack = {}
    files = [SOURCE, MODULE]
    with nullcontext() if args.check else tempfile.TemporaryDirectory(dir=ROOT) as temp:
        for key, text in lines.items():
            dest = AUDIO / f"{key}.mp3"
            current = digest(dest) if dest.exists() else None
            if args.all or not current or previous.get(key) != [text, current]:
                if args.check:
                    raise ValueError(f"Rebuild voice: {key}")
                render = render or synthesizer(args.cache)
                print(f"Synthesizing {key}", flush=True)
                staged = Path(temp) / dest.name
                render(key, text, staged)
                current = digest(staged)
            pack[key] = [text, current]
            files.append(dest)
        if not args.check:
            AUDIO.mkdir(parents=True, exist_ok=True)
            for staged in Path(temp).glob("*.mp3"):
                staged.replace(AUDIO / staged.name)
            rows = [f'  "{key}": {json.dumps(row, ensure_ascii=False)}' for key, row in pack.items()]
            MODULE.write_text(prefix + "{\n" + ",\n".join(rows) + "\n};\n", encoding="utf-8", newline="\n")
    sums = "".join(f"{digest(p)}  {p.relative_to(ROOT).as_posix()}\n" for p in files)
    if args.check:
        if CHECKSUMS.read_text(encoding="utf-8") != sums or set(previous) != set(lines):
            raise ValueError("Voice manifest is out of date")
    else:
        CHECKSUMS.write_text(sums, encoding="utf-8", newline="\n")
    print(f"{len(pack)} voice lines verified")


if __name__ == "__main__":
    build()
