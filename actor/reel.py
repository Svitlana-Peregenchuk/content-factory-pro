"""Reels editing: short shots at 120 beats per minute, camera moves, cuts on the beat, animated captions.
Without captions it becomes a "film": straight cuts, slow camera, fades at both ends. Source audio is optional."""
import json
import subprocess
import wave
from functools import lru_cache
from pathlib import Path

import numpy as np

from PIL import Image, ImageChops, ImageDraw, ImageFilter

from layout import ITALIC, PAD, SANS, SERIF, SHADE, SOFT, WHITE, WIDTH, balance, crop, font, shade, spaced, wrap

FPS, BEAT, HEIGHT = 30, 15, 1920
BASE = 1440  # captions sit above the Instagram caption and buttons
SIZE = (WIDTH, HEIGHT)
MOVES = ("push", "pan", "pull", "pan_back")
CUTS = ("whip", "cut", "zoom", "cut")


def ffmpeg(*args, **kwargs):
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], capture_output=True, **kwargs)
    if r.returncode:
        raise RuntimeError("ffmpeg: " + r.stderr.decode(errors="replace")[-400:])


@lru_cache(None)
def probe(path):
    """Clip length, whether it has sound and whether it was shot in HDR."""
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,color_transfer", "-of", "json",
                        str(path)], capture_output=True, check=True)
    data = json.loads(r.stdout)
    streams = data.get("streams", [])
    return {"seconds": float(data["format"]["duration"]), "sound": any(x.get("codec_type") == "audio" for x in streams),
            "hdr": any(x.get("color_transfer") in ("arib-std-b67", "smpte2084") for x in streams)}


def length(path):
    return probe(path)["seconds"]


def sdr(path, size="-2:1080"):
    """iPhones record in HDR. Without tone mapping, colors look washed out in regular video."""
    return (f"scale={size},zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:param=0.4:desat=0,"
            "zscale=t=bt709:m=bt709:r=tv,format=yuv420p,") if probe(path)["hdr"] else ""


def lighter(path, limit):
    """A copy for Telegram that fits its size limit."""
    out, rate = path.with_name(path.stem + "_tg.mp4"), int(limit * 8 * 0.9 / length(path)) - 128_000
    ffmpeg("-i", path, "-vf", "scale=720:-2", "-c:v", "libx264", "-preset", "veryfast", "-b:v", min(rate, 6_000_000), "-maxrate",
           min(rate, 6_000_000), "-bufsize", min(rate, 6_000_000), "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out)
    return out


def still(path, second, out):
    """One video frame as a photo."""
    ffmpeg("-ss", max(0, min(float(second), length(path) - 0.2)), "-i", path, "-frames:v", 1, "-vf", sdr(path, "-2:1920") + "scale=-2:1920", "-q:v", 2, out)
    return out


def ease_out(t):
    return 1 - (1 - max(0, min(1, t))) ** 3


def glide(t):
    """Fast start and soft landing, so that the motion does not look like a slideshow."""
    return 0.55 * ease_out(t * 1.6) + 0.45 * t


class PhotoShot:
    """Shot made from a photo: the camera pans along a wide frame or pushes in on the main subject."""

    def __init__(self, photo, move, focus, frames, tight=False):
        scale = HEIGHT * 1.16 / photo.height
        scale = max(scale, WIDTH * 1.16 / photo.width)
        self.photo = photo.resize((round(photo.width * scale), round(photo.height * scale)), Image.LANCZOS)
        if scale > 1.4:
            self.photo = self.photo.filter(ImageFilter.UnsharpMask(3, 70, 2))
        self.focus, self.frames, self.tight = focus, frames, tight
        room = self.photo.width - WIDTH * 1.05
        self.move = move if room > WIDTH * 0.25 or not move.startswith("pan") else "push"

    def frame(self, i):
        t, (w, h) = glide(i / self.frames), self.photo.size
        zoom = {"push": 1 + 0.12 * t, "pull": 1.14 - 0.12 * t}.get(self.move, 1.06) * (1.22 if self.tight else 1)
        vw, vh = WIDTH * 1.12 / zoom, HEIGHT * 1.12 / zoom
        fx, fy = self.focus
        if self.move.startswith("pan"):
            # the camera arrives at the main subject instead of leaving it
            low, high = vw / 2 / w, 1 - vw / 2 / w
            fx = max(low, min(high, fx))
            side = -1 if self.move == "pan" else 1
            if (fx - low if side < 0 else high - fx) < 0.12:
                side = -side
            start = max(low, min(high, fx + side * 0.34))
            fx = start + (fx - start) * t
        x = max(0, min(w - vw, fx * w - vw / 2))
        y = max(0, min(h - vh, fy * h - vh / 2))
        return self.photo.resize(SIZE, Image.BILINEAR, box=(x, y, x + vw, y + vh))


class VideoShot:
    """Shot made from a video: frames are read from ffmpeg one by one."""

    def __init__(self, path, start, frames):
        fill = f"{WIDTH}:{HEIGHT}:force_original_aspect_ratio=increase:flags=lanczos"
        # a stalled network read is aborted after 30 seconds instead of blocking the whole edit
        net = ["-rw_timeout", "30000000", "-reconnect", "1", "-reconnect_streamed", "1"] if str(path).startswith("http") else []
        self.process = subprocess.Popen(
            ["ffmpeg", "-v", "error", *net, "-ss", str(start), "-i", str(path), "-an", "-vf",
             f"fps={FPS}," + (sdr(path, fill) or f"scale={fill},") + f"crop={WIDTH}:{HEIGHT},"
             "unsharp=5:5:0.5", "-frames:v", str(frames), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            stdout=subprocess.PIPE)
        self.last = None

    def frame(self, i):
        data = self.process.stdout.read(WIDTH * HEIGHT * 3)
        if len(data) == WIDTH * HEIGHT * 3:
            self.last = Image.frombytes("RGB", SIZE, data)
        if self.last is None:
            raise ValueError("Не удалось прочитать видео")
        return self.last.copy()


class Caption:
    """Caption: lines rise one after another from behind an invisible edge."""

    def __init__(self, title, body, hook):
        size = 148 if hook else 116
        while True:
            tf = font(SERIF, size, 600)
            titles = balance(title, tf, WIDTH - 2 * PAD - 40) if title else []
            if len(titles) <= 3 or size <= 76:
                break
            size -= 10
        bf = font(ITALIC, 56, 600)
        bodies = wrap(body, bf, WIDTH - 2 * PAD - 60)[:2] if body else []
        rows = [(x, tf, round(size * 0.98), WHITE) for x in titles] + [(x, bf, 68 + (20 if not i else 0), SOFT) for i, x in enumerate(bodies)]
        self.rows, y = [], BASE - sum(r[2] for r in rows)
        for text, f, step, color in rows:
            strip = Image.new("L", (WIDTH, step + 34))
            ImageDraw.Draw(strip).text((PAD, step - 8), text, font=f, fill=255, anchor="ls")
            self.rows.append((strip, y, color))
            y += step
        self.shade = shade(SIZE, BASE - sum(r[2] for r in rows) - 420, BASE + 120, 145) if rows else None
        self.dark = Image.new("RGB", SIZE, SHADE)
        self.early = 8 if hook else 0  # the headline is visible almost from the first frame

    def draw(self, frame, i, left):
        if not self.rows:
            return
        frame.paste(self.dark, (0, 0), self.shade)
        for n, (strip, y, color) in enumerate(self.rows):
            t = ease_out((i + self.early - 2 - n * 3) / 11)
            out = ease_out((5 - left) / 5) if left < 5 else 0
            if t <= 0:
                continue
            mask = ImageChops.offset(strip, 0, round(strip.height * (1 - t)))
            if t < 1:
                mask.paste(0, (0, 0, WIDTH, round(strip.height * (1 - t))))
            if out:
                mask = mask.point(lambda v: int(v * (1 - out)))
            frame.paste(color, (0, y), mask)


def join(cut, old, new, t):
    """Transition frame, t from 0 to 1."""
    if cut == "whip":
        x = round(WIDTH * ease_out(t))
        wide = Image.new("RGB", (WIDTH * 2, HEIGHT))
        wide.paste(old, (0, 0))
        wide.paste(new, (WIDTH, 0))
        return wide.crop((x, 0, x + WIDTH, HEIGHT)).filter(ImageFilter.BoxBlur((round(90 * (1 - t)), 0)))
    side = old if t < 0.5 else new
    k = 1 + 0.7 * t if t < 0.5 else 1 + 0.7 * (1 - t)
    w, h = WIDTH / k, HEIGHT / k
    box = ((WIDTH - w) / 2, (HEIGHT - h) / 2, (WIDTH + w) / 2, (HEIGHT + h) / 2)
    small = side.resize((WIDTH // 2, HEIGHT // 2), Image.BILINEAR, box=box)
    return small.filter(ImageFilter.GaussianBlur(9 * (1 - abs(2 * t - 1)))).resize(SIZE, Image.BILINEAR)


def soundtrack(shots, clips, out):
    """Source audio of the videos. Under photos, the previous video keeps playing more quietly, so cuts do not drop into silence."""
    rate, parts, last = 44100, [], None
    for shot in shots:
        clip, size = clips[shot["clip"]], round(shot["frames"] / FPS * rate)
        part, gain = np.zeros((size, 2), np.float32), 1.0
        if clip["kind"] == "video":
            last = [clip["path"], shot["start"]] if probe(clip["path"])["sound"] else None
        else:
            gain = 0.5
        if last and last[1] < length(last[0]):
            r = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(last[1]), "-t", str(size / rate), "-i", str(last[0]), "-map", "0:a:0",
                                "-ac", "2", "-ar", str(rate), "-f", "s16le", "-"], capture_output=True)
            data = np.frombuffer(r.stdout[:len(r.stdout) // 4 * 4], np.int16).reshape(-1, 2)[:size] / 32768
            part[:len(data)] = data * gain
            last[1] += size / rate
        edge = np.minimum(1, np.minimum(np.arange(size), np.arange(size)[::-1]) / (0.06 * rate))
        parts.append(part * edge[:, None].astype(np.float32))
    sound = np.concatenate(parts)
    peak = float(np.abs(sound).max())
    if peak > 0:
        sound *= min(4, 0.8 / peak)
    with wave.open(str(out), "wb") as f:
        f.setnchannels(2), f.setsampwidth(2), f.setframerate(rate)
        f.writeframes((sound * 32767).astype(np.int16).tobytes())
    return peak > 0


def plan(clips, film=False):
    """Places clips on the beat and splits long photo shots into wide and close-up. In "film" mode shots are longer and uncut."""
    shots = []
    for n, clip in enumerate(clips):
        beats = max(3, min(12 if clip["kind"] == "video" else 7 if film else 6, round(float(clip.get("seconds") or 2) * FPS / BEAT)))
        start = 0
        if clip["kind"] == "video":
            beats = max(1, min(beats, int(length(clip["path"]) * FPS / BEAT)))
            start = max(0, min(float(clip.get("start") or 0), length(clip["path"]) - beats * BEAT / FPS))
        parts = [beats]
        if clip["kind"] == "image" and beats >= 4 and not film:
            parts = [beats - 2, 2] if n % 2 == 0 else [beats]
        done = 0
        for k, part in enumerate(parts):
            shots.append({"clip": n, "frames": part * BEAT, "tight": k > 0, "offset": done, "total": beats * BEAT, "start": start,
                          "cut": "cut" if k or film else CUTS[n % len(CUTS)], "move": "push" if k else MOVES[n % len(MOVES)]})
            done += part * BEAT
    return shots


def build(clips, out, brand="", sound=False):
    """clips: photo (RGB) or path, kind, seconds, start, focus, title, body."""
    captions = [Caption(c.get("title", ""), c.get("body", ""), i == 0) for i, c in enumerate(clips)]
    film = not any(c.get("title") or c.get("body") for c in clips)
    brand = "" if film else brand
    shots = plan(clips, film)
    track = Path(out).with_suffix(".wav")
    sound = sound and soundtrack(shots, clips, track)
    total, done = sum(s["frames"] for s in shots), 0
    label = Image.new("L", (WIDTH, 60))
    veil = shade(SIZE, 420, 0, 110)
    if brand:
        spaced(ImageDraw.Draw(label), (WIDTH / 2, 40), brand.upper(), font(SANS, 26, 600), 235, 8, "m")
    encoder = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "-",
         *(["-i", str(track)] if sound else ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"]), "-shortest", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-maxrate", "14M", "-bufsize", "20M",
         "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k" if sound else "64k", "-movflags", "+faststart", str(out)],
        stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    previous = None
    try:
        for n, shot in enumerate(shots):
            clip = clips[shot["clip"]]
            if clip["kind"] == "video":
                source = VideoShot(clip["path"], shot["start"], shot["frames"])
            else:
                source = PhotoShot(clip["photo"], shot["move"], clip.get("focus", (0.5, 0.5)), shot["frames"], shot["tight"])
            steps = {"whip": 8, "zoom": 10}.get(shot["cut"], 0) if n else 0
            for i in range(shot["frames"]):
                frame = source.frame(i)
                clean = frame.copy() if i == shot["frames"] - 1 else None
                if i < steps:
                    frame = join(shot["cut"], previous, frame, (i + 1) / steps)
                age = shot["offset"] + i
                captions[shot["clip"]].draw(frame, age - (steps // 2 if not shot["offset"] else 0), shot["total"] - age)
                if brand:
                    frame.paste(SHADE, (0, 0), veil)
                    frame.paste(WHITE, (0, 250), label)
                light = min(1, (done + 1) / 12, (total - done) / 20) if film else 1
                if light < 1:
                    frame = frame.point(lambda v: round(v * light))
                done += 1
                encoder.stdin.write(frame.tobytes())
                if clean:
                    previous = clean
        encoder.stdin.close()
    except BrokenPipeError:
        pass
    err = encoder.stderr.read().decode(errors="replace")
    if encoder.wait():
        raise RuntimeError("ffmpeg: " + err[-400:])
    return {"seconds": round(length(out), 2), "sound": bool(sound)}
