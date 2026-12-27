"""Generates the flat Metrolist-style PulsePad app icon, tray icon and .ico."""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)

S = 1024
PERIWINKLE = (105, 159, 255, 255)
NAVY = (5, 22, 66, 255)


def draw_icon(size, radius_ratio=0.23, inset_ratio=0.0):
    """Flat periwinkle rounded square with navy waveform bars (scaled from 1024)."""
    k = size / 1024.0
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    inset = int(round(inset_ratio * size))
    radius = int(round(radius_ratio * size))
    d.rounded_rectangle([inset, inset, size - inset - 1, size - inset - 1], radius=radius, fill=PERIWINKLE)

    # Four vertical rounded bars, matching the in-app logo geometry (40x40 viewBox).
    bars = [(8.0, 16.0, 4.4, 8.0), (14.6, 10.0, 4.8, 20.0), (21.6, 13.0, 4.8, 14.0), (28.6, 16.5, 4.2, 7.0)]
    inner = size - inset * 2
    scale = inner / 40.0
    for x, y, w, h in bars:
        x0 = inset + x * scale
        y0 = inset + y * scale
        x1 = x0 + w * scale
        y1 = y0 + h * scale
        d.rounded_rectangle([x0, y0, x1, y1], radius=(w * scale) / 2.0, fill=NAVY)
    return img


icon = draw_icon(S, radius_ratio=0.28, inset_ratio=0.012)
icon.save(ASSETS / "icon-source.png")
icon.resize((512, 512), Image.LANCZOS).save(ASSETS / "icon.png")
icon.resize((256, 256), Image.LANCZOS).save(ASSETS / "icon-256.png")

tray = draw_icon(256, radius_ratio=0.24, inset_ratio=0.015)
tray.resize((32, 32), Image.LANCZOS).save(ASSETS / "tray.png")
tray.save(ASSETS / "tray@2x.png")

icon.save(ASSETS / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("icons written")
