"""Renders a sample Story, a carousel page and a short Reel on your computer, without Apify, Make or any API key.

Usage: python preview_local.py photo.jpg [output folder]
"""
import sys
from pathlib import Path

from PIL import Image, ImageOps

import reel
from layout import compose


def main():
    photo = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGB")
    out = Path(sys.argv[2] if len(sys.argv) > 2 else "preview")
    out.mkdir(parents=True, exist_ok=True)
    text = {"title": "A street worth slowing down for", "subtitle": "Old town, early morning"}
    body = "This sample text shows how the layout fits a headline, a subtitle and a paragraph around your photo."
    frames = {
        "story_cover": ("story", {**text, "number": "01 / 05", "brand": "Andalusia"}),
        "carousel_page": ("carousel", {**text, "body": body, "number": "02 / 05", "signature": "Andalusia"}),
    }
    for name, (kind, words) in frames.items():
        compose(photo, kind, **words)[0].save(out / f"{name}.jpg", quality=94)
    clips = [{"kind": "image", "photo": photo, "seconds": 2, "title": "One photo"},
             {"kind": "image", "photo": photo, "seconds": 2, "title": "Moving camera", "focus": (0.3, 0.4)}]
    print("Reel:", reel.build(clips, out / "reel.mp4", "Andalusia"))
    print("Saved to", out.resolve())


if __name__ == "__main__":
    main()
