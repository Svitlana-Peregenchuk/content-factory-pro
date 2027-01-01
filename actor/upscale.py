"""Upscales small photos with the realesr-general-x4v3 network (BSD-3) on the CPU.

The network only restores fine detail. Large shapes and colors are checked against the source:
scaled back down, the result matches the original photo.
"""
import os
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image

TILE, PAD = 256, 12


@lru_cache(maxsize=1)
def session():
    import onnxruntime
    options = onnxruntime.SessionOptions()
    # Apify gives one core per 4 GB of memory, but the network sees every core of the server and would compete with itself
    options.intra_op_num_threads = max(1, int(os.environ.get("ACTOR_MEMORY_MBYTES") or 4096) // 4096)
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return onnxruntime.InferenceSession(str(Path(__file__).parent / "x4v3.onnx"), options, providers=["CPUExecutionProvider"])


def network(photo):
    x = np.asarray(photo, np.float32).transpose(2, 0, 1) / 255
    _, h, w = x.shape
    x = np.pad(x, ((0, 0), (PAD, PAD), (PAD, PAD)), mode="reflect")
    out = np.zeros((h * 4, w * 4, 3), np.uint8)
    for top in range(0, h, TILE):
        for left in range(0, w, TILE):
            th, tw = min(TILE, h - top), min(TILE, w - left)
            tile = x[None, :, top:top + th + 2 * PAD, left:left + tw + 2 * PAD]
            y = session().run(None, {"input": tile})[0][0]
            y = y[:, PAD * 4:(PAD + th) * 4, PAD * 4:(PAD + tw) * 4]
            out[top * 4:(top + th) * 4, left * 4:(left + tw) * 4] = (y.clip(0, 1) * 255 + 0.5).astype(np.uint8).transpose(1, 2, 0)
    return Image.fromarray(out)


def enlarge(photo, scale):
    """RGB photo enlarged by scale (at most 4x)."""
    size = tuple(round(v * scale) for v in photo.size)
    big = network(photo).resize(size, Image.LANCZOS)
    # compare with the source and restore large shapes and colors that the network shifted
    diff = np.asarray(photo, np.int16) - np.asarray(big.resize(photo.size, Image.BOX), np.int16)
    fix = Image.merge("RGB", [Image.fromarray(((d.clip(-60, 60) + 128)).astype(np.uint8)) for d in diff.transpose(2, 0, 1)])
    fix = np.asarray(fix.resize(size, Image.BICUBIC), np.int16) - 128
    return Image.fromarray((np.asarray(big, np.int16) + fix).clip(0, 255).astype(np.uint8))
