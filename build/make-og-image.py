"""Generate og-image.png (1200x630) from PureMeta's own branding.

Usage:
    curl -sSL -o /tmp/Inter.ttf \
      "https://github.com/google/fonts/raw/main/ofl/inter/Inter%5Bopsz,wght%5D.ttf"
    python build/make-og-image.py /tmp/Inter.ttf

The font is not committed (the site loads Inter from Google Fonts at runtime);
fetch it with the command above when you need to regenerate the card.
Logo geometry mirrors favicon.svg; the gradient and the background orbs mirror
.gradient-text and .ambient-orb in css/styles.css.
"""
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT = sys.argv[1] if len(sys.argv) > 1 else 'Inter.ttf'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'og-image.png'

W, H, SS = 1200, 630, 2            # SS = supersample factor
CW, CH = W * SS, H * SS

INK    = (10, 10, 10)
PAGE   = (250, 250, 250)
VIOLET = (124, 58, 237)
PINK   = (236, 72, 153)
ORANGE = (249, 115, 22)
SLATE  = (100, 116, 139)

def inter(px, weight=400, opsz=None):
    """Inter variable instance. Axis order is [Optical size, Weight]."""
    f = ImageFont.truetype(FONT, px * SS)
    f.set_variation_by_axes([opsz if opsz is not None else min(32, max(14, px)), weight])
    return f

def ramp(width, height):
    """The hero gradient: violet -> pink -> orange, left to right."""
    strip = Image.new('RGB', (width, 1))
    px = strip.load()
    for x in range(width):
        t = x / max(width - 1, 1)
        a, b, u = (VIOLET, PINK, t / 0.5) if t < 0.5 else (PINK, ORANGE, (t - 0.5) / 0.5)
        px[x, 0] = tuple(int(a[i] + (b[i] - a[i]) * u) for i in range(3))
    return strip.resize((width, height))

img = Image.new('RGB', (CW, CH), PAGE)

# ---- ambient orbs (hues and alphas from .ambient-orb) ----
orb = Image.new('RGB', (CW, CH), PAGE)
od = ImageDraw.Draw(orb, 'RGBA')
def blob(cx, cy, r, rgb, a):
    od.ellipse([(cx - r) * SS, (cy - r) * SS, (cx + r) * SS, (cy + r) * SS], fill=rgb + (a,))
blob(60,   30, 310, VIOLET, 58)
blob(1160, 40, 290, PINK,   50)
blob(640,  700, 340, ORANGE, 44)
blob(1010, 560, 230, VIOLET, 34)
orb = orb.filter(ImageFilter.GaussianBlur(radius=110 * SS // 2))
img = Image.blend(img, orb, 0.88)

d = ImageDraw.Draw(img, 'RGBA')

# ---- logo: favicon.svg geometry on its 32x32 viewBox ----
LX, LY, LS = 92, 74, 2.45
def dot(cx, cy, r, rgb):
    x, y, rr = LX + cx * LS, LY + cy * LS, r * LS
    d.ellipse([(x - rr) * SS, (y - rr) * SS, (x + rr) * SS, (y + rr) * SS], fill=rgb)
for cx, cy in [(16,4),(10,5.61),(5.61,10),(4,16),(5.61,22),(10,26.39),(16,28),(22,26.39),(26.39,22)]:
    dot(cx, cy, 2.2, INK)
for cx, cy in [(22,16),(19,21.2),(13,21.2),(10,16),(13,10.8),(19,10.8)]:
    dot(cx, cy, 1.7, INK)
dot(16, 16, 2.0, INK)
dot(22, 5.61, 2.2, VIOLET)
dot(26.39, 10, 2.2, PINK)
dot(28, 16, 2.2, ORANGE)

# ---- wordmark (navbar uses font-extrabold) ----
d.text((190 * SS, 92 * SS), 'PureMeta', font=inter(44, 800, 24), fill=INK, anchor='lm')

# ---- headline: hero is font-extrabold (800) ----
f_h = inter(100, 800, 32)
X, Y1, Y2 = 92, 258, 382
d.text((X * SS, Y1 * SS), 'Clean Images.', font=f_h, fill=INK, anchor='ls')

line2 = 'Zero Uploads.'
bb = d.textbbox((X * SS, Y2 * SS), line2, font=f_h, anchor='ls')
gw, gh = bb[2] - bb[0], bb[3] - bb[1]
mask = Image.new('L', (gw, gh), 0)
ImageDraw.Draw(mask).text((X * SS - bb[0], Y2 * SS - bb[1]), line2, font=f_h, fill=255, anchor='ls')
img.paste(ramp(gw, gh), (bb[0], bb[1]), mask)
d = ImageDraw.Draw(img, 'RGBA')

# ---- supporting line ----
d.text((92 * SS, 452 * SS), 'Strip C2PA, EXIF, GPS and AI tags from photos and video',
       font=inter(34, 400, 20), fill=SLATE, anchor='ls')

# ---- feature pills ----
f_pill = inter(25, 600, 16)
px, py, ph = 92, 508, 54
for label in ['100% in your browser', 'JPEG / PNG / WebP', 'MP4 / MOV']:
    pw = d.textlength(label, font=f_pill) / SS + 50
    d.rounded_rectangle([px * SS, py * SS, (px + pw) * SS, (py + ph) * SS], radius=(ph / 2) * SS,
                        fill=(255, 255, 255, 235), outline=(226, 232, 240, 255), width=max(1, SS))
    d.text(((px + pw / 2) * SS, (py + ph / 2) * SS), label, font=f_pill, fill=(51, 65, 85), anchor='mm')
    px += pw + 16

# ---- accent bar ----
img.paste(ramp(CW, 10 * SS), (0, CH - 10 * SS))

img.resize((W, H), Image.LANCZOS).save(OUT, 'PNG', optimize=True)
print('wrote', OUT)
