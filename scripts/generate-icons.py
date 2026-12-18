#!/usr/bin/env python3
"""Generate every PNG app icon from public/icon.svg (approved Marah icon, 2026-12-18).

Outputs (binary PNGs — they cannot travel through GitHub snapshot push;
they stay local until a binary-capable path or a manual upload):
  public/pwa-192x192.png          PWA / install prompt
  public/pwa-512x512.png          PWA + Google Play store icon (512x512)
  public/pwa-maskable-512x512.png maskable (icon at 80% on brand night)
  public/apple-touch-icon.png     180x180 iOS
  public/favicon.ico              16/32/48 multi-size
  mobile/assets/app-icon.png      512x512 React Native asset
  store-listing/graphics/icon-512.png  Play Console upload copy

The approved Marah artwork is embedded in icon.svg as a base64 WebP
(snapshot push is text-only); this script extracts it. Vector-only SVGs
fall back to cairosvg. Requires Pillow. Run from repo root:
  python3 scripts/generate-icons.py
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SVG = ROOT / "public" / "icon.svg"
NIGHT = (9, 7, 26)  # #09071A, icon background end stop


def render(size: int, flatten: bool = True) -> Image.Image:
    from io import BytesIO
    import base64
    import re

    svg_text = SVG.read_text()
    embedded = re.search(r"data:image/webp;base64,([A-Za-z0-9+/=\s]+)", svg_text)
    if embedded:
        raw = base64.b64decode(re.sub(r"\s+", "", embedded.group(1)))
        art = Image.open(BytesIO(raw)).convert("RGBA").resize((size, size), Image.LANCZOS)
    else:
        import cairosvg

        png = cairosvg.svg2png(url=str(SVG), output_width=size, output_height=size)
        art = Image.open(BytesIO(png)).convert("RGBA")
    # Full-bleed square on brand night: Play/PWA apply their own masking,
    # transparent rounded corners would show white wedges in the store.
    if not flatten:
        return art
    flat = Image.new("RGBA", (size, size), NIGHT + (255,))
    flat.alpha_composite(art)
    return flat


def save(img: Image.Image, rel: str) -> None:
    out = ROOT / rel
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out)
    print(f"{rel}: {img.width}x{img.height}")


def main() -> None:
    icon512 = render(512)
    save(icon512, "public/pwa-512x512.png")
    save(icon512, "mobile/assets/app-icon.png")
    save(icon512, "store-listing/graphics/icon-512.png")
    save(render(192), "public/pwa-192x192.png")
    save(render(180), "public/apple-touch-icon.png")

    # Maskable: keep the artwork inside the 80% safe zone on brand night.
    maskable = Image.new("RGBA", (512, 512), NIGHT + (255,))
    inner = render(410, flatten=False)
    maskable.alpha_composite(inner, (51, 51))
    save(maskable, "public/pwa-maskable-512x512.png")

    favicon = render(48)
    favicon.save(
        ROOT / "public" / "favicon.ico",
        sizes=[(16, 16), (32, 32), (48, 48)],
    )
    print("public/favicon.ico: 16/32/48")


if __name__ == "__main__":
    main()
