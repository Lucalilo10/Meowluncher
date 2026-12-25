"""Builds the Meowluncher icon (assets/icon.png + assets/icon.ico) from assets/logo.webp.

The logo is a wide picture, so it is cropped to a square around the face and
given rounded corners. Run: python tools/make_icon.py
"""

from PIL import Image, ImageDraw
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "src", "assets")
SRC = os.path.join(ASSETS, "logo.webp")
OUT_SIZE = 512

# Where the face sits in the source picture (fractions of width / height) and
# how big the square crop is (fraction of the picture height). Tweak these if
# the logo picture is ever replaced.
FOCUS_X = 0.505
FOCUS_Y = 0.325
CROP_SCALE = 0.88
CORNER_RADIUS = 0.225  # fraction of the icon size


def square_crop(im):
    w, h = im.size
    side = int(round(h * CROP_SCALE))
    left = int(round(w * FOCUS_X - side / 2))
    top = int(round(h * FOCUS_Y - side / 2))
    left = max(0, min(w - side, left))
    top = max(0, min(h - side, top))
    return im.crop((left, top, left + side, top + side))


def rounded_mask(size, radius):
    # draw 4x bigger and downscale so the corners are smooth
    big = size * 4
    m = Image.new("L", (big, big), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, big - 1, big - 1), radius=radius * 4, fill=255)
    return m.resize((size, size), Image.LANCZOS)


def build():
    os.makedirs(ASSETS, exist_ok=True)
    im = Image.open(SRC).convert("RGB")
    sq = square_crop(im).resize((OUT_SIZE, OUT_SIZE), Image.LANCZOS)

    out = Image.new("RGBA", (OUT_SIZE, OUT_SIZE), (0, 0, 0, 0))
    out.paste(sq, (0, 0), rounded_mask(OUT_SIZE, int(OUT_SIZE * CORNER_RADIUS)))

    out.save(os.path.join(ASSETS, "icon.png"))
    out.save(
        os.path.join(ASSETS, "icon.ico"),
        sizes=[(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48), (64, 64), (96, 96), (128, 128), (256, 256)],
    )
    print("icons written to", ASSETS, "from", os.path.relpath(SRC, ROOT))


if __name__ == "__main__":
    build()
