"""Collage Studio — local server for the canvas editor.

  python scripts/studio/server.py [port] [--workspace DIR]   (default 8765)  ->  http://localhost:8765

The code lives here; everything the user makes lives in the workspace folder (see engine.py):
  <workspace>/src  gen  ext  layouts (+ .history)  out  .cache

GET  /api/layouts                 list of layout names
GET  /api/layout/<name>           layout JSON (+ "_mtime")
PUT  /api/layout/<name>           save layout JSON (the previous version is kept in layouts/.history/)
GET  /api/assets                  images in src/ ext/ gen/ with thumbnails
POST /api/preview                 element JSON -> {url, rw, ar}
POST /api/render/<name>           render the saved layout -> {paths}
GET  /api/texture/<kind>?w=&h=     grey paper-texture image for the editor preview -> {url}
POST /api/palette                 layout JSON -> key colours of its pictures {colors, soft}
POST /api/upload?name=<file>      raw image bytes -> saved into <workspace>/src/ -> asset entry
GET  /<path>                      static files: editor (static/), workspace src ext gen out, /cache/
"""
import json
import os
import sys
import threading
import time
import traceback
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import engine
from PIL import Image

ROOT = engine.ROOT                              # the user's workspace
LAYOUTS = engine.LAYOUTS
HISTORY = os.path.join(LAYOUTS, ".history")
STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
SERVED = ("src", "ext", "gen", "out")
RENDER_LOCK = threading.Lock()                  # the engine mutates compose2 globals: one render at a time
UPLOAD_DIR = "src"                              # uploads are the user's own material
UPLOAD_MAX = 40 * 1024 * 1024                   # bytes
UPLOAD_SIDE = 4000                              # longest side kept; bigger photos are scaled down
os.makedirs(HISTORY, exist_ok=True)


def safe_name(name):
    return "".join(ch for ch in name if ch.isalnum() or ch in "_-")


def layout_path(name):
    return os.path.join(LAYOUTS, safe_name(name) + ".json")


def thumb(rel):
    src = os.path.join(ROOT, rel)
    key = rel.replace("/", "_").replace("\\", "_")
    out = os.path.join(engine.CACHE, "thumb_" + os.path.splitext(key)[0] + ".png")
    if not os.path.exists(out) or os.path.getmtime(out) < os.path.getmtime(src):
        im = Image.open(src)
        im.thumbnail((220, 220))
        im.save(out)
    im = Image.open(src)
    alpha = im.mode in ("RGBA", "LA") and im.getchannel("A").getextrema()[0] < 250
    return {"path": rel, "thumb": "/cache/" + os.path.basename(out), "alpha": bool(alpha),
            "size": list(im.size)}


def save_upload(name, data):
    """Check that `data` is an image, store it in src/ under a fresh name, return its asset entry."""
    import io
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
    except Exception:
        raise ValueError("不是能识别的图片（支持 jpg / png / webp / gif / bmp / tiff）")
    try:                                        # phone photos: apply the EXIF rotation
        from PIL import ImageOps
        im = ImageOps.exif_transpose(im)
    except Exception:
        pass
    stem = safe_name(os.path.splitext(os.path.basename(name))[0].replace(" ", "_")) or "upload"
    alpha = im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info)
    im = im.convert("RGBA" if alpha else "RGB")
    if alpha and im.getchannel("A").getextrema()[0] >= 250:      # alpha channel but nothing transparent
        im, alpha = im.convert("RGB"), False
    if max(im.size) > UPLOAD_SIDE:
        im.thumbnail((UPLOAD_SIDE, UPLOAD_SIDE), Image.LANCZOS)
    ext = ".png" if alpha else ".jpg"
    folder = os.path.join(ROOT, UPLOAD_DIR)
    os.makedirs(folder, exist_ok=True)
    fname, k = stem + ext, 2
    while os.path.exists(os.path.join(folder, fname)):           # never overwrite an existing file
        fname, k = "%s_%d%s" % (stem, k, ext), k + 1
    if alpha:
        im.save(os.path.join(folder, fname))
    else:
        im.save(os.path.join(folder, fname), quality=92)
    return dict(thumb(UPLOAD_DIR + "/" + fname), folder=UPLOAD_DIR)


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            sys.stderr.write("%s\n" % (fmt % args))

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(n).decode("utf-8")) if n else None

    # ------------------------------------------------------------- GET
    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        try:
            if path == "/" or path == "/index.html":
                return self.serve_file(os.path.join(STATIC, "index.html"))
            if path.startswith("/api/texture/"):
                q = parse_qs(urlparse(self.path).query)
                with RENDER_LOCK:
                    url = engine.texture_tile(path.rsplit("/", 1)[1], int(q.get("w", [600])[0]), int(q.get("h", [600])[0]))
                return self.send_json({"url": url})
            if path == "/api/layouts":
                names = sorted(f[:-5] for f in os.listdir(LAYOUTS) if f.endswith(".json"))
                return self.send_json(names)
            if path.startswith("/api/layout/"):
                p = layout_path(path.rsplit("/", 1)[1])
                if not os.path.exists(p):
                    return self.send_json({"error": "not found"}, 404)
                with open(p, encoding="utf-8") as f:
                    lay = json.load(f)
                lay["_mtime"] = os.path.getmtime(p)
                return self.send_json(lay)
            if path.startswith("/api/mtime/"):
                p = layout_path(path.rsplit("/", 1)[1])
                return self.send_json({"mtime": os.path.getmtime(p) if os.path.exists(p) else 0})
            if path == "/api/assets":
                out = []
                for d in ("src", "gen", "ext", "ext/covers"):
                    full = os.path.join(ROOT, d)
                    for f in (sorted(os.listdir(full)) if os.path.isdir(full) else []):
                        if f.lower().endswith((".jpg", ".jpeg", ".png")):
                            try:
                                out.append(dict(thumb(d + "/" + f), folder=d))
                            except Exception:          # unreadable / stub files are skipped
                                pass
                return self.send_json(out)
            rel = path.lstrip("/")
            if rel.startswith("cache/"):
                return self.serve_file(os.path.join(engine.CACHE, rel[len("cache/"):]))
            if any(rel.startswith(s + "/") for s in SERVED):
                return self.serve_file(os.path.join(ROOT, rel))
            if rel and os.path.exists(os.path.join(STATIC, rel)):
                return self.serve_file(os.path.join(STATIC, rel))
            self.send_json({"error": "not found"}, 404)
        except Exception as ex:
            traceback.print_exc()
            self.send_json({"error": str(ex)}, 500)

    def serve_file(self, full):
        full = os.path.abspath(full)
        if not any(full.startswith(r + os.sep) for r in (ROOT, STATIC)) or not os.path.isfile(full):
            return self.send_json({"error": "not found"}, 404)
        ext = os.path.splitext(full)[1].lower()
        ctype = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
                 ".jpeg": "image/jpeg", ".json": "application/json"}.get(ext, "application/octet-stream")
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    # ------------------------------------------------------------- PUT / POST
    def do_PUT(self):
        path = unquote(urlparse(self.path).path)
        try:
            if path.startswith("/api/layout/"):
                name = safe_name(path.rsplit("/", 1)[1])
                lay = self.body()
                lay.pop("_mtime", None)
                lay["name"] = name
                p = layout_path(name)
                if os.path.exists(p):                   # keep the previous version
                    stamp = time.strftime("%Y%m%d-%H%M%S")
                    with open(p, encoding="utf-8") as f:
                        old = f.read()
                    with open(os.path.join(HISTORY, "%s.%s.json" % (name, stamp)), "w", encoding="utf-8") as f:
                        f.write(old)
                with open(p, "w", encoding="utf-8") as f:
                    json.dump(lay, f, ensure_ascii=False, indent=1)
                return self.send_json({"ok": True, "mtime": os.path.getmtime(p)})
            self.send_json({"error": "not found"}, 404)
        except Exception as ex:
            traceback.print_exc()
            self.send_json({"error": str(ex)}, 500)

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        try:
            if path == "/api/preview":
                with RENDER_LOCK:
                    return self.send_json(engine.preview(self.body()))
            if path == "/api/palette":
                with RENDER_LOCK:
                    return self.send_json(engine.palette(self.body()))
            if path == "/api/upload":
                n = int(self.headers.get("Content-Length", 0))
                if not n:
                    return self.send_json({"error": "空文件"}, 400)
                if n > UPLOAD_MAX:
                    return self.send_json({"error": "文件太大（上限 40 MB）"}, 413)
                name = parse_qs(urlparse(self.path).query).get("name", ["upload"])[0]
                data = self.rfile.read(n)
                try:
                    return self.send_json(save_upload(name, data))
                except ValueError as ex:
                    return self.send_json({"error": str(ex)}, 400)
            if path.startswith("/api/render/"):
                p = layout_path(path.rsplit("/", 1)[1])
                with open(p, encoding="utf-8") as f:
                    lay = json.load(f)
                with RENDER_LOCK:
                    t = time.time()
                    paths = engine.render(lay)
                return self.send_json({"paths": ["/" + q for q in paths], "seconds": round(time.time() - t, 1)})
            self.send_json({"error": "not found"}, 404)
        except Exception as ex:
            traceback.print_exc()
            self.send_json({"error": str(ex)}, 500)


if __name__ == "__main__":
    nums = [a for a in sys.argv[1:] if a.isdigit()]
    port = int(nums[0]) if nums else 8765
    print("Collage Studio on http://localhost:%d  (workspace: %s)" % (port, ROOT), flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
