"""Photo search in Openverse and Wikimedia Commons, plus a contact sheet the AI uses to verify the place."""
import html
import io
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from functools import lru_cache
from itertools import zip_longest

import requests
from PIL import Image, ImageDraw, ImageOps

from layout import SANS, font

AGENT = {"User-Agent": "content-factory-render/1.1 (automated photo search) python-requests/2.32"}
CELL, COLUMNS, LIMIT = 380, 4, 12
WIKI = threading.Semaphore(1)  # Wikimedia answers 429 when queried from many threads
DEADLINE = time.monotonic() + 80  # the scenario waits three minutes for the search, so a slow archive must not hold up the rest


def get(url, **kwargs):
    """Request with a pause and retry when the archive asks to wait."""
    wiki = "wikimedia.org" in url
    for attempt in range(6):
        with WIKI if wiki else nullcontext():
            if time.monotonic() > DEADLINE:
                raise TimeoutError("архив отвечает слишком медленно")
            r = requests.get(url, **kwargs)
        if r.status_code not in (429, 503) or attempt == 5:
            break
        pause = r.headers.get("Retry-After", "")
        time.sleep(min(20, int(pause) if pause.isdigit() else 2 ** (attempt + 1)))
    r.raise_for_status()
    return r


def clean(value, size):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", str(value or "")))).strip()[:size]


def openverse(query, token):
    r = get("https://api.openverse.org/v1/images/", timeout=25, headers={**AGENT, "Authorization": f"Bearer {token}"},
                     params={"q": query, "license": "cc0,pdm,by", "page_size": 8, "mature": "false"})
    for p in r.json()["results"]:
        free = p["license"] in ("cc0", "pdm")
        yield {"url": p["url"], "thumb": p.get("thumbnail") or p["url"], "page": p["foreign_landing_url"],
               "width": p.get("width") or 0, "height": p.get("height") or 0, "title": clean(p.get("title"), 150),
               "about": clean(", ".join(t["name"] for t in p.get("tags") or []), 300), "author": clean(p.get("creator"), 80),
               "license": "" if free else f"CC {p['license'].upper()} {p.get('license_version') or ''}".strip()}


def commons(query):
    r = get("https://commons.wikimedia.org/w/api.php", timeout=25, headers=AGENT, params={
        "action": "query", "format": "json", "generator": "search", "gsrsearch": f"{query} filetype:bitmap", "gsrnamespace": 6,
        "gsrlimit": 40, "prop": "imageinfo", "iiprop": "url|size|mime|extmetadata", "iiurlwidth": 1920,
        "iiextmetadatafilter": "LicenseShortName|Artist|ImageDescription|Categories"})
    pages = sorted((r.json().get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 0))
    for p in pages:
        info = p["imageinfo"][0]
        meta = {k: clean(v.get("value"), 400) for k, v in (info.get("extmetadata") or {}).items()}
        name = meta.get("LicenseShortName", "")
        # CC BY-SA is skipped: a frame with text on it would have to be released under the same license
        if not re.match(r"(CC0|Public domain|CC BY \d)", name, re.I) or info["mime"] not in ("image/jpeg", "image/png"):
            continue
        big = info.get("thumburl") or info["url"]
        yield {"url": big, "thumb": re.sub(r"/\d+px-", "/500px-", big), "page": info["descriptionurl"],
               "width": info["width"], "height": info["height"], "title": clean(p["title"][5:], 150),
               "about": clean(f"{meta.get('ImageDescription', '')} | {meta.get('Categories', '')}", 500),
               "author": meta.get("Artist", "")[:80], "license": name if name.upper().startswith("CC BY") else ""}


@lru_cache(maxsize=None)
def thumb(small, big):
    for url in (small, big):
        try:
            r = get(url, timeout=20, headers=AGENT)
            return ImageOps.exif_transpose(Image.open(io.BytesIO(r.content))).convert("RGB")
        except Exception:
            continue
    return None


def find(queries, token):
    """Candidates for the exact query, then for the broad one, and a shared sheet of numbered thumbnails."""
    errors, found = [], []

    def ask(job):
        source, query = job
        try:
            return list(openverse(query, token) if source == "openverse" else commons(query))
        except Exception as e:
            errors.append(f"{source}: {type(e).__name__} {getattr(getattr(e, 'response', None), 'status_code', '')}".strip())
            return []

    queries = [q for q in dict.fromkeys(queries) if q]
    with ThreadPoolExecutor(8) as pool:
        groups = list(pool.map(ask, [(s, q) for q in queries for s in ("commons", "openverse")]))
        seen = set()
        # take one from each archive and query in turn, so that the first query does not crowd out the rest
        for p in (p for row in zip_longest(*groups) for p in row if p):
            if p["page"] not in seen and min(p["width"], p["height"]) >= 600:
                seen.add(p["page"])
                found.append(p)
        found = found[:LIMIT]
        images = list(pool.map(lambda p: thumb(p["thumb"], p["url"]), found))
    if None in images:
        errors.append(f"не скачались миниатюры: {images.count(None)}")
    found, images = [p for p, i in zip(found, images) if i], [i for i in images if i]
    if not found:
        return None, [], errors
    rows = -(-len(found) // COLUMNS)
    sheet = Image.new("RGB", (CELL * COLUMNS, CELL * rows), "white")
    d = ImageDraw.Draw(sheet)
    for n, image in enumerate(images):
        x, y = n % COLUMNS * CELL, n // COLUMNS * CELL
        sheet.paste(ImageOps.contain(image, (CELL - 8, CELL - 8)), (x + 4, y + 4))
        d.rectangle((x + 4, y + 4, x + 64, y + 56), fill="black")
        d.text((x + 34, y + 30), str(n + 1), font=font(SANS, 34, 700), fill="white", anchor="mm")
    return sheet, [{"n": n + 1, **{k: v for k, v in p.items() if k != "thumb"}} for n, p in enumerate(found)], errors
