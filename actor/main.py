"""content-factory-render: builds Stories, carousels and Reels from a job sent by Make."""
import asyncio
import base64
import hashlib
import hmac
import html
import json
import os
import re
import tempfile
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from PIL import Image, ImageOps
from pillow_heif import register_heif_opener

import reel
from layout import FORMATS, WIDTH, TextTooLong, choose, compose
from search import AGENT, find
from upscale import enlarge

register_heif_opener()
API = "https://api.apify.com/v2"
TOKEN = os.environ["APIFY_TOKEN"]
STORE = os.environ.get("ACTOR_DEFAULT_KEY_VALUE_STORE_ID") or os.environ["APIFY_DEFAULT_KEY_VALUE_STORE_ID"]
DATASET = os.environ.get("ACTOR_DEFAULT_DATASET_ID") or os.environ["APIFY_DEFAULT_DATASET_ID"]
AUTH = {"Authorization": f"Bearer {TOKEN}"}
MAX_BYTES = 1500 * 1024 * 1024
DRIVE = r"https://drive\.google\.com/(?:file/d/|open\?id=|uc\?.*?id=)([\w-]+)"
KINDS = {"image": {"jpg", "jpeg", "png", "webp", "heic", "heif", "avif"}, "video": {"mov", "mp4", "m4v", "webm", "avi", "mkv"}}
MAX_FILES = 60
TELEGRAM_BYTES = 19_000_000  # Telegram accepts files of up to 20 MB by URL


def call(method, url, **kwargs):
    """Request with three attempts on temporary failures."""
    for attempt in range(3):
        try:
            r = requests.request(method, url, timeout=120, **kwargs)
            if r.status_code < 500 and r.status_code != 429:
                r.raise_for_status()
                return r
        except requests.ConnectionError:
            if attempt == 2:
                raise
        time.sleep(2 * (attempt + 1))
    r.raise_for_status()
    return r


def sign(secret, key):
    """Signs a link: the file opens without an Apify token while the store stays private."""
    alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
    number = int(hmac.new(secret.encode(), key.encode(), hashlib.sha256).hexdigest()[:30], 16)
    out = ""
    while number:
        number, rest = divmod(number, 62)
        out = alphabet[rest] + out
    return out


def drive_url(src):
    """Direct link to a Google Drive file shared by link, or None."""
    m = re.match(DRIVE, src or "")
    return m and f"https://drive.usercontent.google.com/download?id={m[1]}&export=download&confirm=t"


def kind_of(name):
    end = name.rsplit(".", 1)[-1].lower()
    return next((k for k, ends in KINDS.items() if end in ends), None)


def folder_files(link):
    """Photos and videos from a Google Drive folder shared by link. Returns (files, number skipped)."""
    m = re.search(r"/folders/([\w-]+)", link)
    page = requests.get("https://drive.google.com/embeddedfolderview", params={"id": m[1]}, timeout=60) if m else None
    if page is None or page.status_code != 200:
        raise ValueError("папка на Google Drive закрыта. Откройте доступ «Все, у кого есть ссылка»")
    entries = re.findall(r'id="entry-([\w-]+)".*?flip-entry-title">([^<]+)<', page.text, re.S)
    files = [{"name": html.unescape(name), "kind": kind_of(name), "src": f"https://drive.google.com/file/d/{key}/view"}
             for key, name in entries if kind_of(name)]
    if not files:
        raise ValueError("в папке на Google Drive нет фото и видео")
    return files[:MAX_FILES], max(0, len(files) - MAX_FILES)


TELEGRAM = threading.Lock()


def telegram_file(message_id, path):
    """A file over 20 MB from the bot chat: the Bot API cannot serve it, MTProto can (up to 2 GB)."""
    keys = [os.environ.get(k, "").strip() for k in ("TG_API_ID", "TG_API_HASH", "TG_BOT_TOKEN")]
    if not all(keys):
        raise ValueError("видео больше 20 МБ: в Apify ещё не вписаны ключи Telegram")
    with TELEGRAM:  # one login at a time, so that Telegram does not flag them as suspicious
        asyncio.run(telegram_fetch(keys, message_id, path))


async def telegram_fetch(keys, message_id, path):
    from telethon import TelegramClient
    from telethon.sessions import StringSession
    client = TelegramClient(StringSession(), int(keys[0]), keys[1], receive_updates=False)
    await client.start(bot_token=keys[2])
    try:
        message = await client.get_messages(None, ids=message_id)
        if not message or not message.file:
            raise ValueError("сообщение с видео не найдено, перешлите его ещё раз")
        await client.download_media(message, file=str(path))
    finally:
        await client.log_out()


class Sources:
    """Downloads each source once, even if several frames use it."""

    def __init__(self, folder):
        self.folder, self.files = Path(folder), {}
        self.photos, self.enlarged, self.names = {}, set(), {}

    def get(self, src):
        if src not in self.files:
            self.files[src] = self.download(src)
        return self.files[src]

    def download(self, src):
        # kvs://<store>/<key>: a file in Apify storage; a key ending in .b64 holds base64 text
        m = re.fullmatch(r"kvs://([^/]+)/(.+)", src or "")
        path = self.folder / ("src" + hashlib.sha1((src or "").encode()).hexdigest()[:16])
        if (src or "").startswith("tg://"):
            telegram_file(int(src[5:]), path)
            return path
        if drive_url(src):
            url, headers = drive_url(src), {}
        elif m:
            url, headers = f"{API}/key-value-stores/{m[1]}/records/{m[2]}", AUTH
        elif re.match(r"https?://", src or ""):
            url, headers = src, AGENT
        else:
            raise ValueError("Не указан исходный файл")
        for wait in (0, 10, 25):
            time.sleep(wait)
            with call("GET", url, headers=headers, stream=True) as r:
                if drive_url(src) and r.headers.get("Content-Type", "").startswith("text/html"):
                    if "Quota exceeded" in r.text:  # an immediate retry is useless, Google asks to wait
                        raise ValueError("Google Диск временно ограничил скачивание: файлы открывали слишком много раз. Попробуйте позже, до суток")
                    continue
                name = re.search(r'filename="([^"]+)"', r.headers.get("Content-Disposition", ""))
                self.names[src] = name[1] if name else ""
                size = 0
                with path.open("wb") as f:
                    for chunk in r.iter_content(1 << 20):
                        size += len(chunk)
                        if size > MAX_BYTES:
                            raise ValueError("файл больше 1,5 ГБ")
                        f.write(chunk)
                break
        else:
            raise ValueError("Google Диск не отдал файл. Проверьте доступ «Все, у кого есть ссылка»")
        if src.endswith(".b64"):
            path.write_bytes(base64.b64decode(path.read_bytes()))
        return path


def focus(spec):
    clamp = lambda v: max(0.0, min(1.0, float(v if v not in (None, "") else 0.5)))
    return clamp(spec.get("focusX")), clamp(spec.get("focusY"))


# the layout fonts have no emoji: they would come out as empty boxes
EMOJI = re.compile("\\s*[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]+")


def text(spec, *names):
    return {n: EMOJI.sub("", str(spec.get(n) or "")).strip() for n in names}


def picture(src, sources, second=None):
    """RGB photo rotated by EXIF, or a video frame at the given second. A small one is upscaled whole, once for all frames."""
    key = (src, second)
    if key not in sources.photos:
        path = sources.get(src) if second is None else reel.still(sources.get(src), second, sources.folder / f"still{len(sources.photos)}.jpg")
        photo = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        if photo.width * photo.height < 600_000:
            photo = enlarge(photo, min(3, 1920 / min(photo.size)))
            sources.enlarged.add(src)
        sources.photos[key] = photo
    return sources.photos[key]


def full_screen(photo, item):
    """For a full-bleed frame, upscale only the part of the photo that will be visible. Returns (photo, upscaled)."""
    height = FORMATS[item["type"]]["height"]
    index, total = ([int(x) for x in re.findall(r"\d+", str(item.get("number") or ""))] + [2, 2])[:2]
    if item.get("title") and choose(photo, index, total) in ("page", "inset"):
        return photo, False
    width = min(photo.width, photo.height * WIDTH / height)
    tall = width * height / WIDTH
    x, y = ((size - part) * f for size, part, f in zip(photo.size, (width, tall), focus(item)))
    photo = photo.crop((round(x), round(y), round(x + width), round(y + tall)))
    scale = WIDTH / photo.width
    return (enlarge(photo, scale), True) if scale > 1.25 else (photo, False)


def render_image(item, sources, folder):
    src = item.get("image")
    photo, sharper = full_screen(picture(src, sources, item.get("second")), item) if src else (None, False)
    logo = Image.open(sources.get(item["logo"])) if item.get("logo") else None
    frame, cut = compose(photo, item["type"], focus(item), logo=logo,
                         **text(item, "title", "subtitle", "body", "number", "signature", "brand", "credit"))
    out = Path(folder) / f"{item['id']}.jpg"
    frame.save(out, quality=94, subsampling=0)
    return out, "image/jpeg", {"shortened": cut, "enlarged": sharper or src in sources.enlarged}


def render_reel(item, sources, folder):
    clips = []
    for c in item.get("clips") or []:
        clip = {**c, "focus": focus(c), **text(c, "title", "body")}
        if c.get("kind") == "video":
            clip["path"] = sources.get(c.get("src"))
        else:
            clip["photo"] = picture(c.get("src"), sources)
        clips.append(clip)
    if not clips:
        raise ValueError("Для Reels нет ни одного фото или видео")
    out = Path(folder) / f"{item['id']}.mp4"
    return out, "video/mp4", reel.build(clips, out, str(item.get("brand") or ""), bool(item.get("sound")))


def render_preview(item, sources, folder):
    """Small copy for analysis: the whole photo, or several video frames in a row."""
    src, out = item.get("src"), Path(folder) / f"{item['id']}.jpg"
    info = {"src": src, "name": item.get("name") or ""}
    path = sources.get(src)
    info["name"] = info["name"] or sources.names.get(src, "")
    info["kind"] = kind_of(info["name"]) or item.get("kind")
    if info["kind"] == "video":
        info["seconds"] = round(reel.probe(path)["seconds"], 2)
        shares = (0.1, 0.5, 0.85) if info["seconds"] < 9 else (0.05, 0.23, 0.41, 0.59, 0.77, 0.94)
        info["marks"] = [round(info["seconds"] * share, 1) for share in shares]
        frames = []
        for i, second in enumerate(info["marks"]):
            frame = Path(folder) / f"{item['id']}_{i}.jpg"
            reel.ffmpeg("-ss", second, "-i", path, "-frames:v", 1, "-vf", reel.sdr(path) + "scale=-2:512", frame)
            frames.append(Image.open(frame))
        sheet = Image.new("RGB", (sum(f.width for f in frames), 512))
        x = 0
        for frame in frames:
            sheet.paste(frame, (x, 0))
            x += frame.width
    else:
        photo = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        info["width"], info["height"] = photo.size
        side = int(item.get("side") or 1024)
        sheet = ImageOps.contain(photo, (side, side)) if max(photo.size) > side else photo
    sheet.save(out, quality=85)
    return out, "image/jpeg", info


def render_search(item, sources, folder):
    """Contact sheet of found photos for checking the place. An empty result is an answer, not an error."""
    sheet, found, errors = find(item.get("queries") or [], item.get("token") or "")
    out = Path(folder) / f"{item['id']}.jpg"
    (sheet or Image.new("RGB", (64, 64), "white")).save(out, quality=82)
    return out, "image/jpeg", {"found": found, "searchErrors": errors}


RENDER = {"search": render_search, "story": render_image, "carousel": render_image, "reel": render_reel, "preview": render_preview}


def save(path, mime, secret):
    """Saves a file to storage and returns a signed link."""
    url = f"{API}/key-value-stores/{STORE}/records/{path.name}"
    call("PUT", url, headers={**AUTH, "Content-Type": mime}, data=path.read_bytes())
    return url + (f"?signature={sign(secret, path.name)}" if secret else "")


def process(item, sources, folder, secret):
    started = time.time()
    result = {"id": str(item.get("id")), "type": item.get("type"), "ok": False}
    try:
        item["id"] = re.sub(r"[^A-Za-z0-9_-]", "_", result["id"])
        if item["type"] not in RENDER:
            raise ValueError(f"Неизвестный формат: {item['type']}")
        path, mime, info = RENDER[item["type"]](item, sources, folder)
        result.update(info, url=save(path, mime, secret))
        if path.stat().st_size > TELEGRAM_BYTES and mime == "video/mp4":
            result["light"] = save(reel.lighter(path, TELEGRAM_BYTES), mime, secret)
        result.update(ok=True, storeId=STORE, key=path.name, mime=mime, bytes=path.stat().st_size)
    except TextTooLong as e:
        result.update(error=str(e), code="TEXT_TOO_LONG")
    except Exception as e:
        traceback.print_exc()
        result.update(error=str(e).replace(TOKEN, "***")[:300], code="FAILED")
    result["renderSeconds"] = round(time.time() - started, 2)
    return result


def expand(items):
    """Replaces a folder link with the files inside it. Returns (jobs, ready answers about folders)."""
    out, notes = [], []
    for item in items:
        if item.get("type") != "preview" or "/folders/" not in str(item.get("src")):
            out.append(item)
            continue
        note = {"id": item["id"], "type": "folder", "ok": True, "renderSeconds": 0}
        try:
            files, note["skipped"] = folder_files(item["src"])
            out += [{"id": f"{item['id']}_{n}", "type": "preview", **f} for n, f in enumerate(files, 1)]
        except Exception as e:
            note.update(ok=False, error=str(e)[:300])
        notes.append(note)
    if len(out) > 20:
        out = [{**item, "side": 768} for item in out]
    return out, notes


def main():
    job = call("GET", f"{API}/key-value-stores/{STORE}/records/INPUT", headers=AUTH).json()
    items = job["items"] if isinstance(job["items"], list) else json.loads(job["items"])
    store = call("GET", f"{API}/key-value-stores/{STORE}", headers=AUTH).json()["data"]
    with tempfile.TemporaryDirectory() as folder:
        sources = Sources(folder)
        run = lambda item: process(item, sources, folder, store.get("urlSigningSecretKey"))
        items, results = expand(items)
        if all(item.get("type") in ("search", "preview") for item in items):
            with ThreadPoolExecutor(4) as pool:
                results += pool.map(run, items)
        else:
            results += [run(item) for item in items]
    call("POST", f"{API}/datasets/{DATASET}/items", headers=AUTH, json=results)
    for r in results:
        print(r["id"], "ok" if r["ok"] else r["error"], f"{r['renderSeconds']} c")


if __name__ == "__main__":
    main()
