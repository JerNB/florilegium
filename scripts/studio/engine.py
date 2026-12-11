"""Collage engine: one layout JSON in, one finished collage out.

Workspace: the user's own folder with src/ gen/ ext/ layouts/ out/ .cache/ — kept apart from this code.
  Chosen by `--workspace DIR` on the command line, else $FLORILEGIUM_HOME, else ~/Documents/Florilegium.
  python scripts/studio/engine.py [--workspace DIR] <layout name> ...

Layout file (<workspace>/layouts/<name>.json):
  canvas [W, H], paper "#hex", paper_style {kind, grain, vignette}, grade {shadows, highlights, amt},
    paper_style.kind: plain | smooth | rough (watercolour) | kraft | aged     grain: texture strength (1 = default)
  elements: list, bottom -> top. Every element has id, type, x, y (centre, canvas px), w, angle (deg, ccw).
    ghost   translucent white sheet          + h, alpha
    panel   big backdrop sheet               + h, color (+depth texture, edge "clean"|"torn", seed) | src (+ops, fade, fade_to)
    print   photo / artwork print            + src, ops, lift, tear
    cut     RGBA cut-out (irregular edge)    + src, lift, margin (scissor paper edge px), seed
    press   ink printed into the paper (multiply)  + src, ops
    slot    reserved square for a music sticker    + cover, title, artist (drawn only in the preview render)
  notes: [{id, x, y, target, text, done}]   — comments left on the canvas; ignored by the renderer
ops: list applied in order to the source image, e.g. ["crop",[x0,y0,x1,y1]] ["rot",-90] ["tone",{sat,warm,contrast}]
     ["mono",{tint,contrast}] ["border",px,"#hex"] ["warm_white","#hex"] ["on_card",px,"#hex"] ["to_white"]
"""
import hashlib
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

CODE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))     # scripts/: compose2, compose_gen, story
sys.path.insert(0, CODE)


def workspace():
    """The user's collage folder: --workspace DIR, else $FLORILEGIUM_HOME, else ~/Documents/Florilegium."""
    a = sys.argv
    if "--workspace" in a and a.index("--workspace") + 1 < len(a):
        d = a[a.index("--workspace") + 1]
    else:
        d = os.environ.get("FLORILEGIUM_HOME") or os.path.join(os.path.expanduser("~"), "Documents", "Florilegium")
    return os.path.abspath(os.path.expanduser(d))


ROOT = workspace()
for _d in ("src", "gen", "ext", "layouts", "out", ".cache"):
    os.makedirs(os.path.join(ROOT, _d), exist_ok=True)
os.chdir(ROOT)                                   # compose2 & co. use paths relative to the workspace
LAYOUTS = os.path.join(ROOT, "layouts")

import compose2 as c                             # noqa: E402
import compose_gen as g                          # noqa: E402
import story                                     # noqa: E402

CACHE = os.path.join(ROOT, ".cache")            # served at /cache/


def apply_ops(im, ops):
    for op in ops or []:
        k = op[0]
        if k == "crop":
            im = im.crop(tuple(op[1]))
        elif k == "rot":
            im = im.rotate(op[1], expand=True)
        elif k == "tone":
            im = c.tone(im, **op[1])
        elif k == "mono":
            im = c.mono(im, tint=tuple(op[1].get("tint", (0, 0, 0))), contrast=op[1].get("contrast", 1.05))
        elif k == "border":
            im = c.bordered(im, op[1], op[2] if len(op) > 2 else "#F7F4EE")
        elif k == "warm_white":
            im = c.warm_white(im, op[1] if len(op) > 1 else "#FBF8F1")
        elif k == "on_card":
            im = c.on_card(im, op[1], op[2])
        elif k == "to_white":
            im = c.to_white(im)
        else:
            raise ValueError("unknown op %r" % k)
    return im


def source(e):
    """The element's image before placement (native resolution)."""
    if e["type"] == "cut":
        return g.rgba(e["src"])
    return apply_ops(c.load(e["src"]), e.get("ops"))


# ---------------------------------------------------------------- paper & sheets
PAPER_KINDS = ("plain", "smooth", "rough", "kraft", "aged")


def _texture(w, h, kind, grain=1.0):
    """Grey relief (centred on 0) of a paper surface."""
    if kind == "smooth":
        t = c.fbm(w, h) * 0.6 + c.fibers(w, h, n=int(w * h / 2400)) * 0.15
    elif kind == "rough":                         # cold-press watercolour: coarse tooth + fibres
        t = c.fbm(w, h) * 1.4 + c.fbm(w, h, ((5, 1.0), (11, 1.0), (24, 0.6))) * 3.2 + c.fibers(w, h, n=int(w * h / 1000)) * 0.35
    elif kind == "kraft":                         # long dense fibres
        t = c.fbm(w, h) * 2.0 + c.fibers(w, h, n=int(w * h / 300)) * 0.6
    else:                                         # plain / aged
        t = c.fbm(w, h) * 1.6 + c.fibers(w, h, n=int(w * h / 850)) * 0.45
    return t * grain


def make_paper(color, style=None):
    st = style or {}
    kind, grain, vig = st.get("kind", "plain"), float(st.get("grain", 1.0)), float(st.get("vignette", 0.07))
    W, H = c.W, c.H
    base = np.ones((H, W, 3), np.float32) * c.hexrgb(color)
    base += _texture(W, H, kind, grain)[..., None]
    yy, xx = np.mgrid[0:H, 0:W]
    r = np.sqrt(((xx - W / 2) / W) ** 2 + ((yy - H / 2) / H) ** 2)
    if kind == "aged":                            # yellowed patches, browner edges, foxing spots
        stain = c.fbm(W, H, ((300, 1.0), (90, 0.6)))
        stain = np.clip(stain / (np.abs(stain).max() + 1e-6), 0, 1)
        base -= (stain * 14 * grain)[..., None] * np.array([0.6, 0.9, 1.6], np.float32)
        base -= ((r ** 2) * 40)[..., None] * np.array([0.5, 0.8, 1.4], np.float32)
        rr = np.random.default_rng(5)
        spots = Image.new("L", (W, H), 0)
        d = ImageDraw.Draw(spots)
        for _ in range(int(60 * grain)):
            x, y, s = rr.uniform(0, W), rr.uniform(0, H), rr.uniform(2, 9)
            d.ellipse((x - s, y - s, x + s, y + s), fill=int(rr.uniform(40, 110)))
        sp = np.asarray(spots.filter(ImageFilter.GaussianBlur(2.5))).astype(np.float32) / 255
        base -= (sp * 60)[..., None] * np.array([0.6, 0.9, 1.4], np.float32)
    base *= (1 - vig * r ** 2)[..., None]
    return Image.fromarray(np.clip(base, 0, 255).astype(np.uint8)).convert("RGBA")


def ragged(im, amount=1.0, seed=0):
    """Tear all four edges of a sheet: fractal edge line + the pale fibrous core a real tear exposes."""
    r = np.random.default_rng(seed)
    im = im.convert("RGB")
    w, h = im.size
    inside = np.ones((h, w), np.float32) * 1e6

    def edge(n):
        x = np.arange(n, dtype=np.float32)
        line = np.full(n, 10.0 * amount, np.float32)
        for period, amp in ((380, 7), (120, 4.5), (36, 2.4), (8, 1.1)):
            k = r.normal(0, 1, n // period + 3).astype(np.float32)
            line += np.interp(x / period, np.arange(len(k)), k) * amp * amount
        return np.maximum(line, 1.0)

    Y = np.arange(h, dtype=np.float32)[:, None]
    X = np.arange(w, dtype=np.float32)[None, :]
    d_top = Y - edge(w)[None, :]
    d_bot = (h - 1 - Y) - edge(w)[None, :]
    d_left = X - edge(h)[:, None]
    d_right = (w - 1 - X) - edge(h)[:, None]
    inside = np.minimum(np.minimum(d_top, d_bot), np.minimum(d_left, d_right))   # >0 inside the torn sheet
    fringe = 3.0 + 3.0 * amount
    a = np.asarray(im).astype(np.float32)
    fib = np.array([242, 238, 230], np.float32) + r.normal(0, 4, (h, w, 1)).astype(np.float32)
    core = np.clip(1 - inside / fringe, 0, 1)[..., None]
    a = a * (1 - core) + fib * core
    alpha = np.clip(inside + 0.5, 0, 1) * 255
    return Image.fromarray(np.dstack([np.clip(a, 0, 255), alpha]).astype(np.uint8), "RGBA")


def texture_tile(kind, w, h):
    """Grey texture image for the editor preview (128 = no change), cached."""
    kind = kind if kind in PAPER_KINDS else "plain"
    w, h = max(64, min(int(w), 1200)), max(64, min(int(h), 1800))
    path = os.path.join(CACHE, "tex_%s_%dx%d.png" % (kind, w, h))
    if not os.path.exists(path):
        t = _texture(w, h, kind)
        Image.fromarray(np.clip(128 + t * 2.2, 0, 255).astype(np.uint8), "L").save(path)
    return "/cache/" + os.path.basename(path)


def palette(layout, n=8):
    """Key colours of the pictures on the page (print / cut / press), most common first, plus softened versions."""
    px = []
    for e in layout.get("elements", []):
        if e.get("hidden") or e["type"] not in ("print", "cut", "press"):
            continue
        try:
            im = source(e).convert("RGBA")
        except Exception:
            continue
        im.thumbnail((140, 140))
        a = np.asarray(im).reshape(-1, 4)
        a = a[a[:, 3] > 128][:, :3]
        lum = a.mean(1)
        px.append(a[(lum > 25) & (lum < 240)])
    if not px:
        return {"colors": [], "soft": []}
    allp = np.concatenate(px).astype(np.uint8)
    q = Image.fromarray(allp.reshape(1, -1, 3)).quantize(colors=n, method=Image.Quantize.MEDIANCUT)
    pal = np.array(q.getpalette()[: n * 3]).reshape(-1, 3)
    counts = np.bincount(np.asarray(q).ravel(), minlength=n)
    order = np.argsort(-counts)
    hexs = lambda v: "#%02X%02X%02X" % tuple(int(x) for x in np.clip(v, 0, 255))
    cols = [pal[i].astype(np.float32) for i in order if counts[i] > 0]
    soft = []
    for col in cols:                              # paper-friendly: lift toward warm grey, keep a little hue
        g = col.mean()
        s = col * 0.55 + g * 0.45
        s = s * 0.55 + np.array([214, 208, 198], np.float32) * 0.45
        soft.append(hexs(s))
    return {"colors": [hexs(v) for v in cols], "soft": soft}


def box(e):
    w, h = e["w"], e["h"]
    return (round(e["x"] - w / 2), round(e["y"] - h / 2), round(e["x"] + w / 2), round(e["y"] + h / 2))


def render(layout, out_prefix="out/studio_"):
    """Render the clean image (+ a _preview.jpg if the layout has a music slot). Returns the written paths."""
    W, H = layout["canvas"]
    c.W, c.H = W, H
    c.RNG = np.random.default_rng(11)            # same paper grain on every re-render
    c.OUT = out_prefix
    cv = make_paper(layout.get("paper", "#EFEBE4"), layout.get("paper_style"))
    for e in layout["elements"]:
        if e.get("hidden"):
            continue
        t = e["type"]
        if t == "ghost":
            cv = c.ghost(cv, box(e), int(e.get("alpha", 80)), e.get("color", "#FFFFFF"))
        elif t == "panel":
            bx = box(e)
            if e.get("src"):
                im = source(e)
            else:
                im = c.tinted_paper(e.get("color", "#C7D1D9"), bx[2] - bx[0], bx[3] - bx[1], depth=e.get("depth", 1.0))
            if e.get("edge") == "torn" and not e.get("src"):
                cv = g.cut(cv, ragged(im, seed=int(e.get("seed", 0))), (e["x"], e["y"]), bx[2] - bx[0],
                           e.get("angle", 0.0), lift=0.35)
            else:
                cv = c.panel(cv, im, bx, fade=e.get("fade", 0.0), fade_to=e.get("fade_to", "#EFEBE4"),
                             angle=e.get("angle", 0.0))
        elif t == "print":
            cv = c.place(cv, source(e), (e["x"], e["y"]), round(e["w"]), e.get("angle", 0.0),
                         lift=e.get("lift", 1.0), tear=e.get("tear"))
        elif t == "cut":
            cv = g.cut(cv, source(e), (e["x"], e["y"]), round(e["w"]), e.get("angle", 0.0),
                       lift=e.get("lift", 0.7), margin=int(e.get("margin", 0)), seed=int(e.get("seed", 0)))
        elif t == "press":
            cv = c.press(cv, source(e), (e["x"], e["y"]), round(e["w"]), e.get("angle", 0.0))
    name = layout["name"] + ".jpg"
    gr = layout.get("grade", {})
    c.grade(cv, name, shadows=gr.get("shadows", "#3A3030"), highlights=gr.get("highlights", "#FFF6EA"),
            amt=gr.get("amt", 0.10))
    paths = [out_prefix + name]
    for e in layout["elements"]:
        if e["type"] == "slot" and not e.get("hidden"):
            s = round(e["w"])
            x0, y0 = round(e["x"] - s / 2), round(e["y"] - s / 2)
            story.sticker(name, e["cover"], (x0, y0, x0 + s, y0 + s), e.get("title", ""), e.get("artist", ""))
            paths.append(out_prefix + name.replace(".jpg", "_preview.jpg"))
            break
    return paths


# ---------------------------------------------------------------- editor previews
def preview(e, maxdim=900):
    """Small image of how the element will look once placed, cached on disk.
    Returns {url, rw, ar}: displayed width = w * rw, displayed height = displayed width * ar."""
    t = e["type"]
    keyd = {k: e.get(k) for k in ("type", "src", "ops", "margin", "seed", "fade", "fade_to", "cover")}
    if t == "panel":
        keyd["wh"] = (round(e["w"]), round(e["h"]))
    if t == "cut" and e.get("margin"):
        keyd["w"] = round(e["w"] / 20) * 20
    key = hashlib.sha1(json.dumps(keyd, sort_keys=True).encode()).hexdigest()[:16]
    path = os.path.join(CACHE, key + ".png")
    meta = path + ".json"
    if os.path.exists(path) and os.path.exists(meta):
        with open(meta) as f:
            out = json.load(f)
        out["url"] = "/cache/" + key + ".png"          # older caches stored another prefix
        return out
    if t == "slot":
        im = Image.open(e["cover"]).convert("RGB")
        rw, ar = 1.0, 1.0
    elif t == "panel":
        w, h = round(e["w"]), round(e["h"])
        a = np.asarray(c.cover(source(e), w, h)).astype(np.float32)
        fade = e.get("fade", 0.0)
        a = a * (1 - fade) + c.hexrgb(e.get("fade_to", "#EFEBE4")) * fade
        im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
        rw, ar = 1.0, h / w
    elif t == "cut":
        src = source(e)
        w = round(e["w"])
        im = src.resize((w, round(src.height * w / src.width)), Image.LANCZOS)
        if e.get("margin"):
            im = g.scissor_margin(im, int(e["margin"]), seed=int(e.get("seed", 0)))
        rw, ar = im.width / w, im.height / im.width
    else:                                         # print / press
        im = source(e)
        rw, ar = 1.0, im.height / im.width
    im.thumbnail((maxdim, maxdim), Image.LANCZOS)
    im.save(path)
    out = {"url": "/cache/" + key + ".png", "rw": rw, "ar": ar}
    with open(meta, "w") as f:
        json.dump(out, f)
    return out


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--workspace" in args:
        i = args.index("--workspace")
        del args[i:i + 2]
    for name in args:
        with open(os.path.join(LAYOUTS, name + ".json"), encoding="utf-8") as f:
            print(render(json.load(f)))
