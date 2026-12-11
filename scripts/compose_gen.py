"""Two collages made only from Codex-generated materials (gen/*.png), on the sheet-1 skeleton,
plus what the found materials could not give: irregular silhouettes (cut-outs) and torn fragments.
Outputs: out/g_*.jpg
"""
import sys
import numpy as np
from PIL import Image, ImageFilter
import compose2 as c

c.OUT = "out/g_"
G = "gen/"


def rgba(path):
    im = Image.open(path).convert("RGBA")
    return im.crop(im.split()[3].point(lambda v: 255 if v > 12 else 0).getbbox())


def scissor_margin(im, px, color="#F7F3EC", seed=0):
    """Paper margin left by hand-cutting around a silhouette: uneven width, slightly wobbly edge."""
    r = np.random.default_rng(seed)
    a = im.split()[3]
    pad = px * 3
    big = Image.new("RGBA", (im.width + 2 * pad, im.height + 2 * pad), (0, 0, 0, 0))
    im.putalpha(a.point(lambda v: v if v > 60 else 0))
    big.paste(im, (pad, pad), im)
    al =np.asarray(big.split()[3].filter(ImageFilter.GaussianBlur(px))).astype(np.float32) / 255
    h, w = al.shape
    wob = np.asarray(Image.fromarray(r.normal(0, 1, (h // 40 + 2, w // 40 + 2)).astype(np.float32))
                     .resize((w, h), Image.BICUBIC))
    thr = np.clip(0.10 + 0.05 * wob, 0.05, 0.2)            # varying threshold -> uneven margin (never <=0)
    m = np.clip((al - thr) * 40, 0, 1)
    k = 2 * px + 1                                        # opening: drop specks from stray faint alpha
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(k))
                   .filter(ImageFilter.MaxFilter(k))).astype(np.float32) / 255
    paper = np.zeros((h, w, 4), np.float32)
    paper[..., :3] = c.hexrgb(color) + r.normal(0, 3, (h, w, 1))
    paper[..., 3] = m * 255
    base = Image.fromarray(np.clip(paper, 0, 255).astype(np.uint8), "RGBA")
    ba = np.minimum(np.asarray(big.split()[3]).astype(np.float32), m * 255)   # specks outside the cut go too
    big.putalpha(Image.fromarray(ba.astype(np.uint8)))
    return Image.alpha_composite(base, big)


def surface(im, amt=2.0):
    a = np.asarray(im).astype(np.float32)
    a[..., :3] += (c.fbm(im.width, im.height, ((2, 1.0), (40, 0.8))) * amt)[..., None]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")


def cut(cv, im, center, width, angle=0.0, lift=0.7, margin=0, seed=0):
    """Place an RGBA cut-out: supersampled rotation, contact + ambient shadow that follow the silhouette."""
    im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    if margin:
        im = scissor_margin(im, margin, seed=seed)
    im = surface(im)
    big = im.resize((im.width * 2, im.height * 2), Image.BICUBIC)
    big = big.convert("RGBa").rotate(angle, Image.BICUBIC, expand=True).convert("RGBA")
    rot = big.resize((big.width // 2, big.height // 2), Image.LANCZOS)
    x, y = round(center[0] - rot.width / 2), round(center[1] - rot.height / 2)
    alpha = rot.split()[3]
    for blur, off, op in ((1.4, (1, 2), 0.40), (18 * lift, (6 * lift, 14 * lift), 0.22 * lift)):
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


def siesta():
    """午睡: everything closes its eyes in the afternoon — sleeping bust, shut shutters, empty square."""
    cv = c.paper("#F0E8DC")
    cv = c.ghost(cv, (205, 300, 1525, 2010), 80)
    cv = c.panel(cv, c.tinted_paper("#D6B590", 1310, 1530), (110, 400, 1420, 1930))
    cv = c.place(cv, c.bordered(c.load(G + "a_piazza.png"), 20, "#F6F0E4"), (600, 440), 900, -3.5)
    cv = cut(cv, rgba(G + "a_fresco.png"), (380, 1010), 520, -7.0, lift=0.5)
    cv = c.place(cv, c.bordered(c.load(G + "a_shutters.png"), 20, "#F6F0E4"), (1090, 1150), 700, 2.0, lift=1.2)
    cv = cut(cv, rgba(G + "a_bust.png"), (560, 1530), 600, -3.0, lift=1.1)
    cv = cut(cv, rgba(G + "a_lemons.png"), (1245, 1995), 400, 9.0, lift=0.6, margin=7, seed=2)
    cv = cut(cv, rgba(G + "a_letter.png"), (560, 2150), 520, -2.5, lift=0.45)
    c.grade(cv, "siesta.jpg", shadows="#3B2E26", highlights="#FFF1DF")


def intertidal():
    """潮间带: reaching — the sea-worn marble hand, the diver's arms, the coral's fingers."""
    cv = c.paper("#ECEDE8")
    cv = c.ghost(cv, (205, 300, 1525, 2010), 80)
    cv = c.panel(cv, c.tinted_paper("#B7CEC8", 1310, 1530), (110, 400, 1420, 1930))
    cv = c.place(cv, c.bordered(c.load(G + "b_lido.png"), 20, "#F3F3EE"), (600, 440), 900, -3.5)
    cv = cut(cv, rgba(G + "b_chart.png"), (420, 1040), 560, -6.0, lift=0.5)
    cv = c.place(cv, c.load(G + "b_diver.png"), (1090, 1150), 700, 2.5, lift=1.2)
    cv = cut(cv, rgba(G + "b_hand.png"), (560, 1500), 540, -8.0, lift=1.1)
    cv = cut(cv, rgba(G + "b_coral.png"), (1250, 2000), 420, 6.0, lift=0.6, margin=7, seed=4)
    cv = cut(cv, rgba(G + "b_shell.png"), (360, 2090), 270, -12.0, lift=0.6)
    c.grade(cv, "intertidal.jpg", shadows="#26343A", highlights="#F4F7F2", amt=0.08)


if __name__ == "__main__":
    fns = {"a": siesta, "b": intertidal}
    for k in (sys.argv[1:] or list(fns)):
        fns[k]()
