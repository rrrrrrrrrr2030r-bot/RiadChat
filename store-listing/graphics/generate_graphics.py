#!/usr/bin/env python3
"""Generate Riad Chat store graphics locally with Pillow.

Identity comes from the app's own icon (public/icon.svg / pwa-512x512.png):
deep purple -> violet -> fuchsia gradient, gold accents, R icon (slice 10 identity). No third-party
assets. Outputs (next to this script):
  feature-graphic-1024x500.png   Google Play feature graphic
  promo-01-voice-rooms.png       1080x1920 promotional panel
  promo-02-games.png             1080x1920 promotional panel
  promo-03-gifts-families.png    1080x1920 promotional panel

The promo panels are marketing artwork, not literal screenshots; replace or
verify them against real device screenshots before Play submission.
Requires an Arabic font with RAQM shaping (Noto Kufi/Sans Arabic) so the
Arabic text renders connected and RTL.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
ICON = REPO / "public" / "pwa-512x512.png"

FONT_DIR = Path("/usr/share/fonts/truetype/noto")
KUFI_XB = FONT_DIR / "NotoKufiArabic-ExtraBold.ttf"
KUFI_B = FONT_DIR / "NotoKufiArabic-Bold.ttf"
SANS_B = FONT_DIR / "NotoSansArabic-Bold.ttf"
SANS_R = FONT_DIR / "NotoSansArabic-Regular.ttf"

# App identity palette (from public/icon.svg)
DEEP = (59, 7, 100)        # #3B0764
VIOLET = (91, 33, 182)     # #5B21B6
BLUE = (112, 26, 117)      # fuchsia-900, slice 10 identity (name kept)
NIGHT = (15, 7, 40)        # #0F0728
GOLD = (245, 158, 11)      # #F59E0B
GOLD_LIGHT = (253, 224, 71)
SKY = (232, 121, 249)      # fuchsia-400 accent (name kept)
WHITE = (255, 255, 255)
LILAC = (221, 214, 254)


def font(path: Path, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(path), size)


def gradient(w: int, h: int) -> Image.Image:
    """Diagonal DEEP -> VIOLET -> fuchsia gradient with soft glow circles."""
    base = Image.new("RGB", (w, h))
    px = base.load()
    stops = [(0.0, DEEP), (0.55, VIOLET), (1.0, BLUE)]
    for y in range(h):
        for x in range(0, w, 4):
            t = (x / max(w - 1, 1) * 0.45 + y / max(h - 1, 1) * 0.55)
            for i in range(len(stops) - 1):
                t0, c0 = stops[i]
                t1, c1 = stops[i + 1]
                if t0 <= t <= t1:
                    f = (t - t0) / (t1 - t0)
                    color = tuple(int(c0[k] + (c1[k] - c0[k]) * f) for k in range(3))
                    break
            else:
                color = stops[-1][1]
            for dx in range(4):
                if x + dx < w:
                    px[x + dx, y] = color
    glow = Image.new("RGB", (w, h), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-w * 0.25, -h * 0.45, w * 0.45, h * 0.35], fill=(70, 30, 130))
    gd.ellipse([w * 0.62, h * 0.55, w * 1.25, h * 1.35], fill=(90, 25, 110))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(w, h) // 9))
    return Image.blend(base, Image.blend(base, glow, 0.55), 0.8)


def rounded_icon(size: int, radius_ratio: float = 0.22) -> Image.Image:
    icon = Image.open(ICON).convert("RGB").resize((size, size), Image.LANCZOS)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=255
    )
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(icon, (0, 0), mask)
    return out


def text(draw, xy, s, fnt, fill=WHITE, anchor="mm"):
    draw.text(xy, s, font=fnt, fill=fill, anchor=anchor, direction="rtl", language="ar")


def chip(draw, cx, cy, label, fnt, pad_x=26, h=58):
    bbox = draw.textbbox((0, 0), label, font=fnt, direction="rtl", language="ar")
    w = (bbox[2] - bbox[0]) + pad_x * 2
    draw.rounded_rectangle(
        [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2],
        radius=h // 2, fill=(46, 16, 101), outline=(196, 181, 253), width=2,
    )
    text(draw, (cx, cy - 2), label, fnt, fill=LILAC)
    return w


def mic(draw, cx, cy, s, color=GOLD_LIGHT):
    """Simple microphone glyph."""
    draw.rounded_rectangle([cx - s * 0.22, cy - s * 0.55, cx + s * 0.22, cy + s * 0.12],
                           radius=max(1, int(s * 0.20)), fill=color)
    draw.arc([cx - s * 0.42, cy - s * 0.28, cx + s * 0.42, cy + s * 0.42],
             start=15, end=165, fill=color, width=max(3, int(s * 0.09)))
    draw.line([cx, cy + s * 0.42, cx, cy + s * 0.62], fill=color, width=max(3, int(s * 0.09)))
    draw.line([cx - s * 0.28, cy + s * 0.62, cx + s * 0.28, cy + s * 0.62],
              fill=color, width=max(3, int(s * 0.09)))


def gift(draw, cx, cy, s, box=GOLD, ribbon=(220, 38, 38)):
    draw.rounded_rectangle([cx - s / 2, cy - s * 0.18, cx + s / 2, cy + s / 2],
                           radius=int(s * 0.08), fill=box)
    draw.rounded_rectangle([cx - s * 0.56, cy - s * 0.42, cx + s * 0.56, cy - s * 0.14],
                           radius=int(s * 0.08), fill=tuple(min(255, c + 25) for c in box))
    draw.rectangle([cx - s * 0.09, cy - s * 0.42, cx + s * 0.09, cy + s / 2], fill=ribbon)
    for sign in (-1, 1):
        draw.ellipse([cx + sign * s * 0.30 - s * 0.17, cy - s * 0.72,
                      cx + sign * s * 0.30 + s * 0.17, cy - s * 0.40],
                     outline=ribbon, width=max(4, int(s * 0.08)))


def dice(draw, cx, cy, s, pips, face=WHITE, dot=DEEP):
    draw.rounded_rectangle([cx - s / 2, cy - s / 2, cx + s / 2, cy + s / 2],
                           radius=int(s * 0.18), fill=face)
    offs = {1: [(0, 0)], 2: [(-1, -1), (1, 1)], 3: [(-1, -1), (0, 0), (1, 1)],
            4: [(-1, -1), (1, -1), (-1, 1), (1, 1)],
            5: [(-1, -1), (1, -1), (0, 0), (-1, 1), (1, 1)],
            6: [(-1, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (1, 1)]}
    r = s * 0.10
    for ox, oy in offs[pips]:
        x, y = cx + ox * s * 0.27, cy + oy * s * 0.27
        draw.ellipse([x - r, y - r, x + r, y + r], fill=dot)


# ---------------------------------------------------------------- feature ---
def feature_graphic() -> None:
    w, h = 1024, 500
    img = gradient(w, h).convert("RGBA")
    d = ImageDraw.Draw(img, "RGBA")
    # gold baseline accent
    d.rectangle([0, h - 10, w, h], fill=GOLD)
    # icon on the right (RTL start)
    icon = rounded_icon(320)
    img.alpha_composite(icon, (w - 360, 84))
    d.rounded_rectangle([w - 360, 84, w - 40, 404], radius=70,
                        outline=(253, 224, 71, 200), width=4)
    # title block on the left/center
    cx = 318
    text(d, (cx, 128), "رياض شات", font(KUFI_XB, 104), fill=WHITE)
    text(d, (cx, 222), "غرف صوتية - ألعاب جماعية - هدايا وعائلات",
         font(SANS_B, 30), fill=LILAC)
    text(d, (cx, 282), "سهرتك العربية مع الأصدقاء، أينما كنت",
         font(SANS_R, 33), fill=(203, 213, 225))
    labels = ["حتى 20 مايك", "لودو وكيرم", "هدايا خليجية"]
    widths = []
    f = font(SANS_B, 29)
    for lab in labels:
        bb = d.textbbox((0, 0), lab, font=f, direction="rtl", language="ar")
        widths.append(bb[2] - bb[0] + 52)
    total = sum(widths) + 18 * (len(labels) - 1)
    x = cx + total / 2  # RTL: first chip on the right
    for lab, cw in zip(labels, widths):
        chip(d, x - cw / 2, 372, lab, f)
        x -= cw + 18
    img.convert("RGB").save(HERE / "feature-graphic-1024x500.png")
    print("feature-graphic-1024x500.png", img.size)


# ------------------------------------------------------------------ promo ---
def promo_shell(title: str, subtitle: str):
    w, h = 1080, 1920
    img = gradient(w, h).convert("RGBA")
    d = ImageDraw.Draw(img, "RGBA")
    d.rectangle([0, h - 14, w, h], fill=GOLD)
    icon = rounded_icon(150)
    img.alpha_composite(icon, (w - 210, 64))
    text(d, (w - 245, 140), title, font(KUFI_XB, 74), fill=WHITE, anchor="rm")
    text(d, (w / 2, 300), subtitle, font(SANS_B, 42), fill=LILAC)
    # phone frame
    px0, py0, px1, py1 = 110, 390, w - 110, h - 110
    d.rounded_rectangle([px0, py0, px1, py1], radius=64, fill=NIGHT,
                        outline=(167, 139, 250), width=5)
    d.rounded_rectangle([w / 2 - 90, py0 + 26, w / 2 + 90, py0 + 40],
                        radius=7, fill=(60, 50, 110))
    return img, d, (px0, py0, px1, py1)


def promo_voice() -> None:
    img, d, (x0, y0, x1, y1) = promo_shell(
        "غرف صوتية مباشرة", "حتى 20 مايكًا في الغرفة الواحدة")
    # room header inside phone
    d.rounded_rectangle([x0 + 44, y0 + 84, x1 - 44, y0 + 214], radius=36,
                        fill=(38, 22, 84), outline=(124, 58, 237), width=3)
    text(d, (x1 - 84, y0 + 132), "غرفة سهرة الخليج", font(KUFI_B, 46), anchor="rm")
    text(d, (x1 - 84, y0 + 186), "مباشر الآن - المستمعون يتحدثون", font(SANS_R, 33),
         fill=LILAC, anchor="rm")
    d.ellipse([x0 + 84, y0 + 116, x0 + 116, y0 + 148], fill=(239, 68, 68))
    # seats grid 4 x 3
    seat_colors = [VIOLET, BLUE, (124, 58, 237), (192, 38, 211),
                   (147, 51, 234), (37, 99, 235), (109, 40, 217), (14, 116, 144),
                   (126, 34, 206), (29, 78, 216), (88, 28, 135), (3, 105, 161)]
    names = ["أبو فهد", "نورة", "سالم", "ريم", "خالد", "لمى",
             "عمر", "هند", "فيصل", "دانة", "ماجد", "سارة"]
    cols, rows = 4, 3
    gx0, gy0 = x0 + 70, y0 + 300
    gw, gh = (x1 - x0 - 140) / cols, 262
    for i in range(cols * rows):
        cx = gx0 + gw * (cols - 1 - i % cols) + gw / 2  # RTL order
        cy = gy0 + gh * (i // cols) + 92
        r = 74
        if i == 0:  # speaking seat: gold ring
            d.ellipse([cx - r - 12, cy - r - 12, cx + r + 12, cy + r + 12],
                      outline=GOLD, width=7)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=seat_colors[i],
                  outline=(196, 181, 253), width=3)
        text(d, (cx, cy - 8), names[i][:1], font(KUFI_XB, 62))
        mic(d, cx + r - 6, cy + r - 10, 54, color=GOLD_LIGHT if i % 3 else (148, 163, 184))
        text(d, (cx, cy + r + 42), names[i], font(SANS_B, 34), fill=LILAC)
    # chat bubbles
    by = gy0 + gh * rows + 36
    bubbles = [("أهلًا بالجميع، نورتوا الغرفة", True), ("يا هلا! جاهزين للعبة بعد السهرة؟", False)]
    for msg, mine in bubbles:
        f = font(SANS_R, 36)
        bb = d.textbbox((0, 0), msg, font=f, direction="rtl", language="ar")
        bw = bb[2] - bb[0] + 64
        bx1 = x1 - 64 if mine else x0 + 64 + bw
        bx0 = bx1 - bw
        d.rounded_rectangle([bx0, by, bx1, by + 92], radius=34,
                            fill=VIOLET if mine else (38, 22, 84))
        text(d, ((bx0 + bx1) / 2, by + 44), msg, f)
        by += 122
    img.convert("RGB").save(HERE / "promo-01-voice-rooms.png")
    print("promo-01-voice-rooms.png", img.size)


def promo_games() -> None:
    img, d, (x0, y0, x1, y1) = promo_shell(
        "ألعاب جماعية", "العب مع ربعك مباشرة داخل الغرفة")
    games = [("لودو", (220, 38, 38)), ("كيرم", (217, 119, 6)),
             ("دومينو", (192, 38, 211)), ("أونو", (22, 163, 74)),
             ("جاكارو", (147, 51, 234)), ("بلوت", (190, 24, 93))]
    cols, rows = 2, 3
    gx0, gy0 = x0 + 56, y0 + 110
    gw = (x1 - x0 - 112 - 36) / cols
    gh = 330
    for i, (name, color) in enumerate(games):
        col = cols - 1 - i % cols  # RTL
        row = i // cols
        tx0 = gx0 + col * (gw + 36)
        ty0 = gy0 + row * (gh + 36)
        d.rounded_rectangle([tx0, ty0, tx0 + gw, ty0 + gh], radius=44,
                            fill=(38, 22, 84), outline=color, width=4)
        cx, cy = tx0 + gw / 2, ty0 + 128
        if i % 3 == 0:
            dice(d, cx - 62, cy, 118, 5)
            dice(d, cx + 66, cy + 8, 118, 3, face=GOLD_LIGHT)
        elif i % 3 == 1:
            for k, ang in enumerate((-14, 0, 14)):
                card = Image.new("RGBA", (104, 148), (0, 0, 0, 0))
                cd = ImageDraw.Draw(card)
                cd.rounded_rectangle([2, 2, 102, 146], radius=16,
                                     fill=[WHITE, GOLD_LIGHT, SKY][k])
                text(cd, (52, 70), ["٧", "٩", "آس"][k], font(KUFI_XB, 52), fill=DEEP)
                card = card.rotate(ang, expand=True, resample=Image.BICUBIC)
                img.alpha_composite(card, (int(cx - card.width / 2 + (k - 1) * 58),
                                           int(cy - card.height / 2)))
        else:
            for k in range(4):
                d.ellipse([cx - 108 + k * 58, cy - 34, cx - 40 + k * 58, cy + 34],
                          fill=[(220, 38, 38), GOLD, (22, 163, 74), SKY][k],
                          outline=WHITE, width=3)
        text(d, (cx, ty0 + gh - 62), name, font(KUFI_B, 52))
    # coin games strip
    sy = gy0 + rows * (gh + 36) + 6
    d.rounded_rectangle([x0 + 56, sy, x1 - 56, sy + 196], radius=44,
                        fill=(69, 26, 3), outline=GOLD, width=4)
    for k in range(2):
        cx = x0 + 132 + k * 104
        d.ellipse([cx - 46, sy + 52, cx + 46, sy + 144], fill=GOLD,
                  outline=GOLD_LIGHT, width=5)
        text(d, (cx, sy + 96), "ذهب", font(KUFI_B, 34), fill=(69, 26, 3))
    text(d, (x1 - 84, sy + 100), "ألعاب عملات باحتمالات معلنة",
         font(SANS_B, 34), fill=GOLD_LIGHT, anchor="rm")
    img.convert("RGB").save(HERE / "promo-02-games.png")
    print("promo-02-games.png", img.size)


def promo_gifts() -> None:
    img, d, (x0, y0, x1, y1) = promo_shell(
        "هدايا وعائلات", "هدايا بلمسة خليجية ومجتمع يجمعكم")
    # gift grid
    gift_colors = [(245, 158, 11), (220, 38, 38), (147, 51, 234),
                   (192, 38, 211), (22, 163, 74), (219, 39, 119)]
    gift_names = ["تاج الملوك", "وردة حمراء", "صقر الخليج", "يخت ملكي", "قهوة عربية", "قلب العشاق"]
    cols, rows = 3, 2
    gx0, gy0 = x0 + 56, y0 + 110
    gw = (x1 - x0 - 112 - 72) / cols
    gh = 360
    for i in range(cols * rows):
        col = cols - 1 - i % cols
        row = i // cols
        tx0 = gx0 + col * (gw + 36)
        ty0 = gy0 + row * (gh + 36)
        d.rounded_rectangle([tx0, ty0, tx0 + gw, ty0 + gh], radius=44,
                            fill=(38, 22, 84), outline=(124, 58, 237), width=3)
        gift(d, tx0 + gw / 2, ty0 + 158, 150, box=gift_colors[i])
        text(d, (tx0 + gw / 2, ty0 + gh - 58), gift_names[i], font(SANS_B, 38))
    # family card
    fy = gy0 + rows * (gh + 36) + 10
    d.rounded_rectangle([x0 + 56, fy, x1 - 56, fy + 400], radius=44,
                        fill=(38, 22, 84), outline=GOLD, width=4)
    text(d, (x1 - 104, fy + 76), "عائلة رياض", font(KUFI_B, 54), anchor="rm")
    text(d, (x1 - 104, fy + 148), "مهام يومية - نقاط - ترتيب العائلات",
         font(SANS_R, 38), fill=LILAC, anchor="rm")
    # member avatars row (RTL)
    for k in range(6):
        cx = x1 - 150 - k * 104
        cy = fy + 262
        d.ellipse([cx - 46, cy - 46, cx + 46, cy + 46],
                  fill=[VIOLET, BLUE, (147, 51, 234), (192, 38, 211),
                        (109, 40, 217), (14, 116, 144)][k],
                  outline=GOLD_LIGHT if k == 0 else (196, 181, 253), width=4)
        text(d, (cx, cy - 4), ["ر", "ن", "س", "ل", "خ", "د"][k], font(KUFI_XB, 42))
    # progress bar
    bx0, bx1, by = x0 + 104, x1 - 104, fy + 344
    d.rounded_rectangle([bx0, by, bx1, by + 30], radius=15, fill=(30, 20, 70))
    d.rounded_rectangle([bx1 - (bx1 - bx0) * 0.72, by, bx1, by + 30],
                        radius=15, fill=GOLD)
    img.convert("RGB").save(HERE / "promo-03-gifts-families.png")
    print("promo-03-gifts-families.png", img.size)


if __name__ == "__main__":
    feature_graphic()
    promo_voice()
    promo_games()
    promo_gifts()
