"""Collage compositor v2 — material quality first.

Framework for every sheet (same as the reference collages):
  paper  ->  ghost panel (translucent)  ->  image backdrop panel  ->  2-4 prints that break the panel edge
  -> one original text slip  ->  global grade (split tone, grain, vignette).
Every print gets: matte black point, its own fine surface noise, a 1px cut-edge highlight,
supersampled rotation (clean anti-aliased edges) and a two-layer shadow (contact + ambient).
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps, ImageEnhance

W, H = 1600, 2400
SRC, EXT, OUT = "src/", "ext/", "out/v2_"
RNG = np.random.default_rng(11)


def hexrgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32)


def up(a, w, h):
    return np.asarray(Image.fromarray(a.astype(np.float32)).resize((w, h), Image.BICUBIC))


def fbm(w, h, octaves=((4, 1.0), (16, 0.7), (64, 0.6), (300, 1.2))):
    """Sum of upsampled noise: scale in px, amplitude."""
    out = np.zeros((h, w), np.float32)
    for s, a in octaves:
        n = RNG.normal(0, 1, (max(h // s, 2), max(w // s, 2))).astype(np.float32)
        out += up(n, w, h) * a
    return out


def fibers(w, h, n=4500):
    layer = Image.new("L", (w, h), 128)
    d = ImageDraw.Draw(layer)
    for _ in range(n):
        x, y = RNG.uniform(0, w), RNG.uniform(0, h)
        ang, ln = RNG.uniform(0, np.pi), RNG.uniform(6, 34)
        v = int(128 + RNG.choice([-1, 1]) * RNG.uniform(6, 22))
        d.line([(x, y), (x + np.cos(ang) * ln, y + np.sin(ang) * ln)], fill=v, width=1)
    layer = layer.filter(ImageFilter.GaussianBlur(0.7))
    return np.asarray(layer).astype(np.float32) - 128


# ---------------------------------------------------------------- surfaces
def paper(color):
    base = np.ones((H, W, 3), np.float32) * hexrgb(color)
    tex = fbm(W, H) * 1.6 + fibers(W, H) * 0.45
    base += tex[..., None]
    yy, xx = np.mgrid[0:H, 0:W]
    r = np.sqrt(((xx - W / 2) / W) ** 2 + ((yy - H / 2) / H) ** 2)
    base *= (1 - 0.07 * r ** 2)[..., None]
    return Image.fromarray(np.clip(base, 0, 255).astype(np.uint8)).convert("RGBA")


def tinted_paper(color, w, h, depth=1.0):
    """A sheet of coloured paper: fibres + mottling, no photographic content."""
    a = np.ones((h, w, 3), np.float32) * hexrgb(color)
    a += ((fbm(w, h) * 1.8 + fibers(w, h, n=int(w * h / 520)) * 0.5) * depth)[..., None]
    yy = np.linspace(-1, 1, h)[:, None, None]
    a *= 1 - 0.04 * yy                                      # faint light falloff top->bottom
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def ghost(cv, box, alpha=70, color="#FFFFFF"):
    layer = Image.new("RGBA", cv.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).rectangle(box, fill=tuple(int(c) for c in hexrgb(color)) + (alpha,))
    return Image.alpha_composite(cv, layer)


# ---------------------------------------------------------------- image prep
def load(path, crop=None):
    im = Image.open(path).convert("RGB")
    return im.crop(crop) if crop else im


def cover(im, w, h):
    """Centre-crop to the box aspect, then resize."""
    r = w / h
    if im.width / im.height > r:
        nw = int(im.height * r); x = (im.width - nw) // 2; im = im.crop((x, 0, x + nw, im.height))
    else:
        nh = int(im.width / r); y = (im.height - nh) // 2; im = im.crop((0, y, im.width, y + nh))
    return im.resize((w, h), Image.LANCZOS)


def tone(im, sat=1.0, warm=0.0, contrast=1.0):
    im = ImageEnhance.Color(im).enhance(sat)
    im = ImageEnhance.Contrast(im).enhance(contrast)
    if warm:
        a = np.asarray(im).astype(np.float32); a[..., 0] += 8 * warm; a[..., 2] -= 8 * warm
        im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    return im


def mono(im, tint=(0, 0, 0), contrast=1.05):
    g = ImageEnhance.Contrast(ImageOps.grayscale(im)).enhance(contrast)
    a = np.asarray(g).astype(np.float32)[..., None].repeat(3, 2) + np.array(tint, np.float32)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def colorize(im, color, strength=1.0):
    """Keep only the luminance texture of an image and dye it a colour."""
    g = np.asarray(ImageOps.grayscale(im)).astype(np.float32)
    g = (g - g.mean()) * strength
    a = hexrgb(color)[None, None, :] + g[..., None]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def warm_white(im, white="#FBF8F1"):
    a = np.asarray(im).astype(np.float32) * hexrgb(white) / 255.0
    return Image.fromarray(a.astype(np.uint8))


def bordered(im, px, color="#F7F4EE"):
    return ImageOps.expand(im, border=px, fill=tuple(int(c) for c in hexrgb(color)))


def to_white(im):
    a = np.asarray(im).astype(np.float32)
    small = im.resize((im.width // 32, im.height // 32), Image.BOX)
    ground = np.asarray(small.filter(ImageFilter.MaxFilter(5)).resize(im.size, Image.BICUBIC)).astype(np.float32)
    a = np.clip(a / np.maximum(ground, 1) * 255 / 0.925, 0, 255)
    return Image.fromarray(a.astype(np.uint8))


def on_card(im, pad, color):
    card = np.ones((im.height + 2 * pad, im.width + 2 * pad, 3), np.float32) * hexrgb(color)
    card[pad:pad + im.height, pad:pad + im.width] *= np.asarray(im.convert("RGB")).astype(np.float32) / 255
    return Image.fromarray(card.astype(np.uint8))


# ---------------------------------------------------------------- print finish + placement
def finish_print(im, black=14, white=246, surface=2.2):
    """Matte photographic print: lifted blacks, softened whites, own surface noise, cut-edge light."""
    a = np.asarray(im).astype(np.float32)
    a = black + a * (white - black) / 255.0
    a += (fbm(im.width, im.height, ((2, 1.0), (40, 0.8))) * surface)[..., None]
    e = 0.30                                              # 1px bright cut edge, 1px darker ring inside
    for sl in (np.s_[0, :], np.s_[-1, :], np.s_[:, 0], np.s_[:, -1]):
        a[sl] = a[sl] * (1 - e) + 255 * e
    for sl in (np.s_[1, 1:-1], np.s_[-2, 1:-1], np.s_[1:-1, 1], np.s_[1:-1, -2]):
        a[sl] *= 0.93
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def tear_bottom(im, at=0.93, seed=3):
    """Rip the bottom edge: ragged line + the white fibrous core that a real tear exposes."""
    r = np.random.default_rng(seed)
    w, h = im.size
    x = np.arange(w, dtype=np.float32)
    line = np.full(w, h * at, np.float32)
    for period, amp in ((420, 9), (130, 5), (38, 2.6), (9, 1.2)):          # fractal ragged edge
        n = r.normal(0, 1, w // period + 3).astype(np.float32)
        line += np.interp(x / period, np.arange(len(n)), n) * amp
    fringe = 3 + 5 * np.abs(np.interp(x / 60, np.arange(w // 60 + 3), r.normal(0, 1, w // 60 + 3)))
    fringe += r.uniform(0, 2.2, w)                                           # hairy fibres
    Y = np.arange(h, dtype=np.float32)[:, None]
    a = np.asarray(im.convert("RGB")).astype(np.float32)
    core = (Y >= line - fringe) & (Y < line)
    fib = np.array([244, 240, 232], np.float32) + r.normal(0, 4, (h, w, 1)).astype(np.float32)
    a = np.where(core[..., None], fib, a)
    alpha = np.clip(line - Y + 0.5, 0, 1) * 255                              # anti-aliased tear line
    out = np.dstack([np.clip(a, 0, 255), alpha]).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def place(cv, im, center, width, angle=0.0, lift=1.0, finish=True, contact=0.42, ambient=0.24, tear=None):
    im = im.convert("RGB")
    im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    if finish:
        im = finish_print(im)
    if tear:
        im = tear_bottom(im, at=tear)
    # supersampled rotation on premultiplied alpha: clean edges, no dark fringe
    big = im.convert("RGBA").resize((im.width * 2, im.height * 2), Image.BICUBIC)
    big = big.convert("RGBa").rotate(angle, Image.BICUBIC, expand=True).convert("RGBA")
    rot = big.resize((big.width // 2, big.height // 2), Image.LANCZOS)
    x, y = round(center[0] - rot.width / 2), round(center[1] - rot.height / 2)
    alpha = rot.split()[3]
    for blur, off, op in ((1.6, (1, 2), contact), (24 * lift, (7 * lift, 18 * lift), ambient * lift)):
        pad = int(blur * 3) + 4
        m = Image.new("L", (rot.width + 2 * pad, rot.height + 2 * pad), 0)
        m.paste(alpha, (pad, pad))
        m = m.filter(ImageFilter.GaussianBlur(blur)).point(lambda v, op=op: int(v * op))
        sh = Image.new("RGBA", m.size, (34, 26, 22, 255)); sh.putalpha(m)
        layer = Image.new("RGBA", cv.size, (0, 0, 0, 0))
        layer.paste(sh, (int(x - pad + off[0]), int(y - pad + off[1])), sh)
        cv = Image.alpha_composite(cv, layer)
    layer = Image.new("RGBA", cv.size, (0, 0, 0, 0))
    layer.paste(rot, (x, y), rot)
    return Image.alpha_composite(cv, layer)


def panel(cv, im, box, fade=0.0, fade_to="#EFEBE4", angle=0.0):
    """Large backdrop print, mounted flat (low lift)."""
    w, h = box[2] - box[0], box[3] - box[1]
    p = np.asarray(cover(im, w, h)).astype(np.float32)
    p = p * (1 - fade) + hexrgb(fade_to) * fade
    p = Image.fromarray(np.clip(p, 0, 255).astype(np.uint8))
    return place(cv, p, ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2), w, angle, lift=0.45, contact=0.3)


def press(cv, im, center, width, angle=0.0):
    """Ink printed straight into the paper (multiply), with a little ink-spread softness."""
    im = im.convert("RGB").resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    im = im.filter(ImageFilter.GaussianBlur(0.5))
    im = im.rotate(angle, Image.BICUBIC, expand=True, fillcolor=(255, 255, 255))
    x, y = round(center[0] - im.width / 2), round(center[1] - im.height / 2)
    c = np.asarray(cv).astype(np.float32)
    ink = np.asarray(im).astype(np.float32) / 255.0
    ink = 1 - (1 - ink) * 0.93                                 # ink never fully opaque: paper shows through
    x0, y0, x1, y1 = max(x, 0), max(y, 0), min(x + im.width, W), min(y + im.height, H)
    c[y0:y1, x0:x1, :3] *= ink[y0 - y:y1 - y, x0 - x:x1 - x]
    return Image.fromarray(c.astype(np.uint8))


def grade(cv, name, shadows="#3A3030", highlights="#FFF6EA", amt=0.10, grain=4.0):
    a = np.asarray(cv.convert("RGB")).astype(np.float32)
    L = (a.mean(axis=2, keepdims=True) / 255.0)
    a = a + (hexrgb(shadows) - 128) * (1 - L) * amt + (hexrgb(highlights) - 128) * L * amt * 0.6
    g = RNG.normal(0, grain, (H, W)).astype(np.float32)
    g = np.asarray(Image.fromarray(g).resize((W // 1, H // 1)))   # luma grain
    g = np.asarray(Image.fromarray(((g / grain) * 40 + 128).clip(0, 255).astype(np.uint8))
                   .filter(ImageFilter.GaussianBlur(0.55))).astype(np.float32)
    a += ((g - 128) / 40 * grain * 1.6)[..., None]
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(OUT + name, quality=95, subsampling=0)
    print("saved", OUT + name)


# ================================================================ sheets
def s1_invincible_summer():
    cv = paper("#F1ECE5")
    cv = ghost(cv, (205, 300, 1525, 2010), 80)
    cv = panel(cv, tinted_paper("#C7D1D9", 1310, 1530), (110, 400, 1420, 1930))  # Farren-sky blue sheet
    monet = load(SRC + "6.jpg", (153, 118, 1594, 1124))
    farren = tone(load(SRC + "10.jpg", (117, 69, 1173, 1587)), sat=0.95)
    relief = tone(load(SRC + "8.jpg", (10, 70, 1230, 1222)), sat=0.92, warm=0.4)
    cv = place(cv, monet, (600, 440), 900, -3.5)
    cv = place(cv, farren, (1085, 1140), 760, 2.0, lift=1.2)
    cv = place(cv, bordered(relief, 26), (545, 1540), 720, 3.0)
    cv = press(cv, to_white(load(EXT + "rose.jpg", (40, 140, 1880, 2640))), (1235, 2000), 430, -6)
    slip = warm_white(bordered(load(SRC + "13.jpg", (250, 965, 1070, 1165)), 18, "#FFFFFF"))
    cv = place(cv, slip, (600, 2135), 600, -1.2, lift=0.6)
    grade(cv, "01_invincible_summer.jpg", shadows="#3B3236", highlights="#FFF1E6")


def s2_thorns():
    # two columns: left = paper (wire -> Wilde -> PANIC), right = dark gallery wall (drawing + quote as its wall label)
    cv = paper("#EEE6DA")
    cv = ghost(cv, (130, 250, 880, 2200), 55)
    cv = panel(cv, tinted_paper("#35231E", 650, 1780, depth=0.8), (840, 300, 1490, 2080))  # gallery wall
    carracci = load(SRC + "9.jpg", (98, 152, 1148, 1543))
    wilde = tone(load(EXT + "wilde.jpg", (60, 60, 1860, 3130)), sat=0.85, warm=0.3)
    razor = tone(load(EXT + "razor.jpg", (0, 0, 1024, 700)), sat=0.7, warm=0.6, contrast=1.05)
    cv = place(cv, bordered(razor, 18, "#F4EFE6"), (480, 390), 660, -4.0)
    cv = place(cv, carracci, (1165, 830), 560, -1.5, lift=1.1)
    cv = place(cv, warm_white(load(SRC + "12.jpg")), (1165, 1650), 540, 1.0, lift=0.8)
    cv = place(cv, bordered(wilde, 22, "#E8DDC9"), (605, 1085), 580, 3.0, lift=1.2)
    cv = place(cv, on_card(load(SRC + "17.jpg"), 40, "#F3ECE1"), (545, 1960), 630, -3.0)
    grade(cv, "02_thorns.jpg", shadows="#3A2420", highlights="#FFF0E2")


def s3_at_sea():
    cv = paper("#E8E7E3")
    cv = ghost(cv, (170, 120, 1500, 1000), 70)
    shadow = mono(load(SRC + "14.jpg").rotate(-90, expand=True), tint=(1, 2, 4), contrast=1.1)
    cv = panel(cv, shadow, (110, 820, 1490, 1800), fade=0.12, fade_to="#E8E7E3")
    wave = mono(load(EXT + "wave.jpg", (40, 40, 1880, 1520)), tint=(2, 2, 4), contrast=1.1)
    concert = mono(load(SRC + "15.jpg"), tint=(0, 1, 3))
    cv = place(cv, bordered(wave, 22), (770, 500), 1060, -2.0)
    cv = place(cv, concert, (530, 1570), 640, -2.5, lift=1.2)
    card = mono(load(SRC + "13.jpg"), tint=(2, 2, 2), contrast=1.0)
    cv = place(cv, warm_white(card, "#F9F8F5"), (1120, 2010), 620, 1.2, lift=0.7)
    grade(cv, "03_at_sea.jpg", shadows="#2C3134", highlights="#F6F4EE", amt=0.08)


def s4_revelacion():
    cv = paper("#EEECE7")
    cv = ghost(cv, (240, 480, 1520, 2240), 70)
    page = load(EXT + "atkins3.jpg", (170, 130, 1735, 2225))
    cv = panel(cv, page, (150, 560, 1420, 2140), fade=0.20, fade_to="#EEECE7")
    banner = load(SRC + "5.jpg", (0, 300, 1280, 790))
    cv = place(cv, banner, (800, 410), 1300, -2.5, tear=0.905)
    cv = place(cv, bordered(load(EXT + "atkins2.jpg"), 16), (560, 1250), 620, 3.5, lift=1.1)
    cv = place(cv, load(SRC + "11.jpg", (3, 259, 1247, 1353)), (1110, 1680), 700, -2.0, lift=1.2)
    cv = place(cv, bordered(load(EXT + "atkins1.jpg"), 14), (450, 1980), 400, -5.0)
    grade(cv, "04_revelacion.jpg", shadows="#22283A", highlights="#F6F3EC", amt=0.09)


def s5_black_star():
    cv = paper("#EFE9E4")
    cv = ghost(cv, (230, 160, 1500, 1460), 70)
    wall = load(SRC + "7.jpg", (0, 0, 1200, 320))
    cv = panel(cv, wall, (110, 250, 1090, 1580))
    nebula = mono(load(SRC + "20.jpg"), tint=(5, 0, 7), contrast=1.05)
    cv = place(cv, bordered(nebula, 26, "#EDE7E1"), (1320, 400), 430, -3.0)
    cv = place(cv, load(EXT + "comet.jpg"), (1290, 1180), 470, 4.0)
    cv = place(cv, load(SRC + "7.jpg", (3, 367, 1254, 1359)), (760, 760), 1080, -2.5, lift=1.2)
    cv = place(cv, load(EXT + "eclipse.jpg"), (500, 1720), 680, -3.0)
    cv = press(cv, load(SRC + "19.jpg"), (1170, 2000), 700, 5)
    grade(cv, "05_black_star.jpg", shadows="#30243A", highlights="#FFF3EA")


if __name__ == "__main__":
    fns = {"1": s1_invincible_summer, "2": s2_thorns, "3": s3_at_sea, "4": s4_revelacion, "5": s5_black_star}
    for k in (sys.argv[1:] or list(fns)):
        fns[k]()
