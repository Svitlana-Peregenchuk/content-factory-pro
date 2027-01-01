"""Magazine-style layout for Stories and carousels: cover, photo and text pages, full-bleed frames."""
import re
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

FONTS = Path(__file__).parent / "fonts"
WIDTH, PAD = 1080, 84
PAPER, INK, MUTED = (246, 242, 234), (28, 26, 24), (122, 112, 100)
WHITE, SOFT = (252, 249, 243), (226, 220, 210)
SHADE = (10, 10, 12)

# top and bottom: margins that the Instagram interface covers in Stories
FORMATS = {
    "story": {"height": 1920, "top": 250, "bottom": 1670},
    "carousel": {"height": 1350, "top": 84, "bottom": 1272},
}
SERIF, ITALIC, SANS = "CormorantGaramond.ttf", "CormorantGaramond-Italic.ttf", "Manrope.ttf"


class TextTooLong(ValueError):
    pass


@lru_cache(maxsize=None)
def font(name, size, weight):
    f = ImageFont.truetype(str(FONTS / name), size)
    f.set_variation_by_axes([weight])
    return f


def split_long(word, f, width):
    parts, cur = [], ""
    for ch in word:
        if cur and f.getlength(cur + ch) > width:
            parts.append(cur)
            cur = ch
        else:
            cur += ch
    return parts + [cur]


def wrap(text, f, width):
    # short prepositions and conjunctions stick to the next word and never end a line
    text = re.sub(r"(?<!\S)([^\W\d]{1,2}) (?=\S)", "\\1\u00a0", " ".join((text or "").split()))
    # keep a number with its unit, and a name with its number: 2 200 000 €, Casa 20
    text = re.sub(r"(?<=\d) (?=\d{3}\b|€|%|м²|м2)|(?<=[A-Za-z]) (?=\d)", "\u00a0", text)
    lines, cur = [], ""
    for raw in filter(None, text.split(" ")):
        for word in split_long(raw, f, width):
            trial = f"{cur} {word}".strip()
            if f.getlength(trial) <= width:
                cur = trial
            else:
                lines.append(cur)
                cur = word
    if cur:
        lines.append(cur)
    return lines


def balance(text, f, width):
    """Headline without a lonely last word: narrow the column while the number of lines stays the same."""
    lines = wrap(text, f, width)
    if len(lines) < 2:
        return lines
    low = width
    longest = max(f.getlength(w) for w in " ".join(lines).split(" "))
    while low - 20 > max(width * 0.55, longest):
        trial = wrap(text, f, low - 20)
        if len(trial) > len(lines):
            break
        lines, low = trial, low - 20
    return lines


def spaced(d, xy, text, f, fill, gap, anchor="l"):
    """Letter-spaced text."""
    width = sum(f.getlength(c) + gap for c in text) - gap
    x = xy[0] - (width if anchor == "r" else width / 2 if anchor == "m" else 0)
    for ch in text:
        d.text((x, xy[1]), ch, font=f, fill=fill, anchor="ls")
        x += f.getlength(ch) + gap
    return width


def shorten(body):
    body = body.rstrip()
    cuts = [m.end() for m in re.finditer(r"[.!?…]+[»\")]*(?=\s)", body)]
    return body[: cuts[-1]].rstrip() if cuts else None


def text_block(title, subtitle, body, width, limit, sizes):
    """Picks the headline size, then shortens the body sentence by sentence. Returns rows with their spacing."""
    body, cut = (body or "").strip(), False
    while True:
        for size in sizes:
            tf, sf, bf = font(SERIF, size, 500), font(ITALIC, 50, 500), font(SANS, 38, 400)
            rows = [(x, tf, "title", round(size * 0.94)) for x in balance(title, tf, width)]
            if len(rows) > 3 and size != sizes[-1]:
                continue
            if subtitle:
                rows += [(x, sf, "subtitle", 58 + (22 if not i else 0)) for i, x in enumerate(wrap(subtitle, sf, width))]
            if body:
                rows += [(x, bf, "body", 56 + (38 if not i else 0)) for i, x in enumerate(wrap(body, bf, width))]
            height = sum(r[3] for r in rows)
            if height <= limit:
                return rows, height, cut
        body = shorten(body) if body else None
        if body is None:
            raise TextTooLong("Текст не помещается на кадр, его нужно сократить")
        cut = True


def draw_block(d, x, y, rows, colors):
    for line, f, role, step in rows:
        y += step
        d.text((x, y - round(step * 0.16) if role == "title" else y - 14), line, font=f, fill=colors[role], anchor="ls")
    return y


def crop(photo, size, focus):
    return ImageOps.fit(photo, size, Image.LANCZOS, centering=focus)


def shade(size, start, end, strength):
    """Vertical gradient: transparent at start, dense at end."""
    width, height = size
    smooth = lambda t: t * t * (3 - 2 * t)
    column = Image.new("L", (1, height))
    column.putdata([int(strength * smooth(max(0, min(1, (y - start) / (end - start))))) for y in range(height)])
    return column.resize((width, height))


def credit_line(frame, kind, credit, dark):
    """Small photo credit along the right edge, as the CC BY license requires."""
    if not credit:
        return
    f = font(SANS, 17, 500)
    strip = Image.new("L", (round(f.getlength(credit)) + 8, 28))
    ImageDraw.Draw(strip).text((4, 20), credit, font=f, fill=200, anchor="ls")
    strip = strip.rotate(90, expand=True)
    y = FORMATS[kind]["bottom"] - 60 - strip.height
    frame.paste(SOFT if dark else MUTED, (WIDTH - 40, y), strip)


def footer(d, kind, number, signature, logo, frame, dark):
    y, color = FORMATS[kind]["bottom"], SOFT if dark else MUTED
    small = font(SANS, 23, 500)
    if number:
        spaced(d, (PAD, y), number.replace(" ", ""), small, color, 3)
    if logo:
        mark = ImageOps.contain(logo.convert("RGBA"), (260, 56), Image.LANCZOS)
        frame.paste(mark, (WIDTH - PAD - mark.width, y - 40), mark)
    elif signature:
        spaced(d, (WIDTH - PAD, y), signature.upper(), small, color, 4, "r")


def masthead(d, kind, name):
    """Full-width masthead on the cover."""
    name, gap = name.upper(), 10
    size = next(s for s in range(190, 40, -4)
                if sum(font(SERIF, s, 500).getlength(c) + gap for c in name) - gap <= WIDTH - 2 * PAD)
    y = FORMATS[kind]["top"] + round(size * 0.66)
    spaced(d, (WIDTH / 2, y), name, font(SERIF, size, 500), WHITE, gap, "m")
    return y


def full(photo, kind, focus, title, subtitle, body, number, signature, logo, brand=""):
    """Full-bleed photo. With brand set, this is the cover."""
    height, bottom = FORMATS[kind]["height"], FORMATS[kind]["bottom"]
    frame = crop(photo, (WIDTH, height), focus)
    rows, size, cut = text_block(title, subtitle, body, WIDTH - 2 * PAD, height * 0.42,
                                 (138, 124, 110, 98, 88) if brand else (112, 100, 88))
    top = bottom - 74 - size
    dark = Image.new("RGB", frame.size, SHADE)
    frame.paste(dark, (0, 0), shade(frame.size, top - 380, bottom, 205))
    d = ImageDraw.Draw(frame)
    if brand:
        frame.paste(dark, (0, 0), shade(frame.size, FORMATS[kind]["top"] + 330, FORMATS[kind]["top"] - 160, 120))
        line = masthead(d, kind, brand) + 34
        d.line((PAD, line, WIDTH - PAD, line), fill=SOFT, width=1)
        signature = signature if signature.lower() != brand.lower() else ""
    draw_block(d, PAD, top, rows, {"title": WHITE, "subtitle": SOFT, "body": WHITE})
    footer(d, kind, number, signature, logo, frame, True)
    return frame, cut


def page(photo, kind, focus, title, subtitle, body, number, signature, logo, inset=False):
    """Magazine page: photo with almost no cropping, text on light paper."""
    height, bottom = FORMATS[kind]["height"], FORMATS[kind]["bottom"]
    frame = Image.new("RGB", (WIDTH, height), PAPER)
    rows, size, cut = text_block(title, subtitle, body, WIDTH - 2 * PAD, height * 0.40, (112, 100, 88, 78))
    d = ImageDraw.Draw(frame)
    colors = {"title": INK, "subtitle": MUTED, "body": INK}
    if inset:
        head = [r for r in rows if r[2] != "body"]
        tail = [r for r in rows if r[2] == "body"]
        y = draw_block(d, PAD, FORMATS[kind]["top"] - 20, head, colors) + 40
        space = bottom - 90 - sum(r[3] for r in tail) - y
        frame.paste(crop(photo, (WIDTH - PAD, round(space)), focus), (PAD, round(y)))
        draw_block(d, PAD, y + space + 8, tail, colors)
    else:
        space = round(bottom - 84 - size - 26)
        frame.paste(crop(photo, (WIDTH, space), focus), (0, 0))
        draw_block(d, PAD, space + 26, rows, colors)
    footer(d, kind, number, signature, logo, frame, False)
    return frame, cut


def words(kind, title, subtitle, body, number, signature, logo):
    """Page without a photo: large headline and text on paper."""
    height, top, bottom = (FORMATS[kind][k] for k in ("height", "top", "bottom"))
    frame = Image.new("RGB", (WIDTH, height), PAPER)
    rows, size, cut = text_block(title, subtitle, body, WIDTH - 2 * PAD - 40, height * 0.6, (156, 140, 124, 110, 96, 84))
    d = ImageDraw.Draw(frame)
    y = top + max(0, (bottom - 90 - top - size) // 2)
    d.line((PAD, y - 10, PAD + 120, y - 10), fill=INK, width=2)
    draw_block(d, PAD, y + 20, rows, {"title": INK, "subtitle": MUTED, "body": INK})
    footer(d, kind, number, signature, logo, frame, False)
    return frame, cut


def choose(photo, index, total):
    """The cover comes first. Landscape photos go on pages, portrait photos fill the frame."""
    if index == 1:
        return "cover"
    if photo.height > photo.width * 1.15 or (index == total and total > 2):
        return "full"
    return "inset" if index % 2 else "page"


def compose(photo, kind, focus=(0.5, 0.5), title="", subtitle="", body="", number="", signature="", brand="", logo=None, credit=""):
    """photo: RGB, already rotated by EXIF, or None. Without text, returns just the cropped photo."""
    if not (title or subtitle or body):
        return crop(photo, (WIDTH, FORMATS[kind]["height"]), focus), False
    if photo is None:
        return words(kind, title, subtitle, body, number, signature, logo)
    index, total = ([int(x) for x in re.findall(r"\d+", number)] + [2, 2])[:2]
    layout = choose(photo, index, total)
    args = (photo, kind, focus, title, subtitle, body, number, signature, logo)
    if layout in ("cover", "full"):
        frame, cut = full(*args, brand=(brand or signature) if layout == "cover" else "")
    else:
        frame, cut = page(*args, inset=layout == "inset")
    credit_line(frame, kind, credit, layout in ("cover", "full"))
    return frame, cut
