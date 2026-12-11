"""9:16 Instagram-story versions of sheets 3 and 5, each with a reserved slot for the music sticker.

Writes two files per sheet:
  out/story_XX.jpg          clean image to post (slot left empty for Instagram's own sticker)
  out/story_XX_preview.jpg  same image with the album cover mocked into the slot (preview only)
"""
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import compose2 as c

c.W, c.H = 1350, 2400
c.OUT = "out/story_"
FONT = "C:/Windows/Fonts/"


def sticker(name, cover_path, box, title, artist):
    """Mock Instagram's album sticker: rounded cover, soft shadow, white title lines below."""
    base = Image.open(c.OUT + name).convert("RGBA")
    x0, y0, x1, _ = box
    s = x1 - x0
    cover = Image.open(cover_path).convert("RGB").resize((s, s), Image.LANCZOS)
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, s - 1, s - 1), radius=int(s * 0.06), fill=255)
    sh = Image.new("RGBA", base.size, (0, 0, 0, 0))
    sm = Image.new("L", base.size, 0)
    sm.paste(mask, (x0 + 6, y0 + 16))
    sh.putalpha(sm.filter(ImageFilter.GaussianBlur(22)).point(lambda v: v * 0.45))
    base = Image.alpha_composite(base, sh)
    base.paste(cover, (x0, y0), mask)
    txt = Image.new("RGBA", base.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(txt)
    f1, f2 = ImageFont.truetype(FONT + "segoeuib.ttf", 40), ImageFont.truetype(FONT + "segoeui.ttf", 32)
    cx = x0 + s // 2
    d.text((cx, y0 + s + 46), title, font=f1, fill=(255, 255, 255, 235), anchor="mm")
    d.text((cx, y0 + s + 92), artist, font=f2, fill=(255, 255, 255, 170), anchor="mm")
    halo = txt.split()[3].filter(ImageFilter.GaussianBlur(6)).point(lambda v: v * 0.35)
    shadow = Image.new("RGBA", base.size, (40, 40, 40, 0)); shadow.putalpha(halo)
    base = Image.alpha_composite(Image.alpha_composite(base, shadow), txt)
    base.convert("RGB").save(c.OUT + name.replace(".jpg", "_preview.jpg"), quality=95, subsampling=0)


def st2_thorns():
    # the song puts Wilde "on my side": the sticker hangs right beside Wilde's portrait, on the dark wall
    cv = c.paper("#EEE6DA")
    cv = c.ghost(cv, (120, 520, 700, 2140), 55)
    cv = c.panel(cv, c.tinted_paper("#35231E", 570, 1330, depth=0.8), (700, 230, 1270, 1560))
    razor = c.tone(c.load(c.EXT + "razor.jpg", (0, 0, 1024, 700)), sat=0.7, warm=0.6, contrast=1.05)
    cv = c.place(cv, c.bordered(razor, 18, "#F4EFE6"), (420, 400), 640, -4.0)
    cv = c.place(cv, c.load(c.SRC + "9.jpg", (98, 152, 1148, 1543)), (990, 610), 450, -1.5, lift=1.1)
    wilde = c.tone(c.load(c.EXT + "wilde.jpg", (60, 60, 1860, 3130)), sat=0.85, warm=0.3)
    cv = c.place(cv, c.bordered(wilde, 22, "#E8DDC9"), (420, 1110), 520, 3.0, lift=1.2)
    cv = c.place(cv, c.on_card(c.load(c.SRC + "17.jpg"), 40, "#F3ECE1"), (390, 1850), 540, -3.0)
    cv = c.place(cv, c.warm_white(c.load(c.SRC + "12.jpg")), (975, 1800), 540, 1.5, lift=0.8)
    c.grade(cv, "02_thorns.jpg", shadows="#3A2420", highlights="#FFF0E2")
    sticker("02_thorns.jpg", c.EXT + "covers/queen.jpg", (775, 1000, 1175, 1400), "Cemetery Gates", "The Smiths")


def st3_at_sea():
    # Le Gray's horizon continues straight into Sugimoto's (the U2 cover) — no line on the horizon.
    cv = c.paper("#E8E7E3")
    cv = c.ghost(cv, (140, 170, 1250, 880), 70)
    shadow = c.mono(c.load(c.SRC + "14.jpg").rotate(-90, expand=True), tint=(1, 2, 4), contrast=1.1)
    cv = c.panel(cv, shadow, (90, 960, 1260, 1760), fade=0.12, fade_to="#E8E7E3")
    wave = c.mono(c.load(c.EXT + "wave.jpg", (40, 40, 1880, 1520)), tint=(2, 2, 4), contrast=1.1)
    cv = c.place(cv, c.bordered(wave, 22), (500, 620), 800, -0.8)
    concert = c.mono(c.load(c.SRC + "15.jpg"), tint=(0, 1, 3))
    cv = c.place(cv, concert, (450, 1390), 560, -2.5, lift=1.2)
    card = c.mono(c.load(c.SRC + "13.jpg"), tint=(2, 2, 2), contrast=1.0)
    cv = c.place(cv, c.warm_white(card, "#F9F8F5"), (930, 1860), 560, 1.2, lift=0.7)
    c.grade(cv, "03_at_sea.jpg", shadows="#2C3134", highlights="#F6F4EE", amt=0.08)
    sticker("03_at_sea.jpg", c.EXT + "covers/u2.jpg", (880, 392, 1280, 792), "No Line On The Horizon", "U2")


def st5_black_star():
    # grid of rhymes: nebula <-> black-star drawing, eclipse (black disc) <-> Blackstar cover (black star)
    cv = c.paper("#EFE9E4")
    cv = c.ghost(cv, (170, 140, 1260, 1240), 70)
    cv = c.panel(cv, c.load(c.SRC + "7.jpg", (0, 0, 1200, 320)), (90, 200, 1000, 1180))
    cv = c.place(cv, c.load(c.SRC + "7.jpg", (3, 367, 1254, 1359)), (630, 640), 960, -2.5, lift=1.2)
    nebula = c.mono(c.load(c.SRC + "20.jpg"), tint=(5, 0, 7), contrast=1.05)
    cv = c.place(cv, c.bordered(nebula, 26, "#EDE7E1"), (350, 1330), 400, -3.0)
    cv = c.press(cv, c.load(c.SRC + "19.jpg"), (920, 1400), 620, 5)
    cv = c.place(cv, c.load(c.EXT + "eclipse.jpg"), (420, 1900), 560, -2.5)
    c.grade(cv, "05_black_star.jpg", shadows="#30243A", highlights="#FFF3EA")
    sticker("05_black_star.jpg", c.EXT + "covers/blackstar.png", (790, 1700, 1170, 2080), "Blackstar", "David Bowie")


if __name__ == "__main__":
    fns = {"2": st2_thorns, "3": st3_at_sea, "5": st5_black_star}
    for k in (sys.argv[1:] or list(fns)):
        fns[k]()
