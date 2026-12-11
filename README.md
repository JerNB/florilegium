# Florilegium · 拾花集

*A florilegium is a medieval "gathering of flowers": passages picked from many books and bound into one.*
This project does the same with paintings, photographs, songs and books.

**Human observation, AI amplification.** A person chooses the real artworks; Codex generates the small pieces that connect them; a song or a passage of literature gives the page its idea. The real works carry the page, and the generated pieces echo and bridge them.

## Tool and workspace are separate

This repository is the **tool**: a Claude Code skill plus the Collage Studio engine and canvas. It holds no one's personal pictures or collages.
Your own material lives in a local **workspace** folder (default `~/Documents/Florilegium`), which is never committed.

| Path | What it is |
|---|---|
| `SKILL.md`, `reference/` | The Claude Code skill: the rules and workflow for making a page |
| `scripts/compose2.py`, `compose_gen.py`, `story.py` | Compositing library: paper, prints, cut-outs, shadows, torn edges, Instagram-story stickers |
| `scripts/studio/engine.py` | Renders one layout JSON into a finished collage (field reference in its docstring) |
| `scripts/studio/server.py`, `static/` | **Collage Studio**: a local canvas editor (move / scale / rotate, upload your own photos, background templates, palettes from the page's own pictures, pinned notes) |
| `examples/` | A demo workspace: Codex-generated pieces and two all-generated layouts |

A workspace looks like this:

```
src/  your photos (uploads land here)   gen/  generated pieces   ext/  found images + CREDITS.md
layouts/<name>.json  one file per collage   out/  renders   .cache/
```

## Run

```
pip install pillow numpy
python scripts/studio/server.py 8765                         # workspace: ~/Documents/Florilegium
python scripts/studio/server.py 8765 --workspace examples    # try the demo
python scripts/studio/engine.py --workspace DIR <layout>     # render DIR/out/studio_<layout>.jpg
```

The workspace can also be set with the `FLORILEGIUM_HOME` environment variable.

To use it as a skill, copy `SKILL.md`, `reference/` and `scripts/` into `~/.claude/skills/florilegium/`.

## Rules the collages follow

1. The dominant images are real (the author's own material or public-domain / openly licensed works); AI-generated material is limited to small accents, unless a page is explicitly made all-generated.
2. Every generated piece is tied to a real work through one relationship: making the painted real, passing on a gesture, finishing the story, or a colour bridge.
3. Colour first: backdrop colours are sampled from the page's own pictures.
4. Every found image has its source and licence recorded.
