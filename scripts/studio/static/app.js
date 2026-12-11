// Collage Studio editor. Layout JSON is the single source of truth; it autosaves to the server,
// and reloads by itself when the file changes on disk (e.g. Claude edited it).
"use strict";
const $ = (s) => document.querySelector(s);
const vp = $("#viewport"), board = $("#board"), stage = $("#stage"), selbox = $("#selbox");

const S = {
  L: null, name: null, sel: null, scale: 0.3, fitMode: true, mode: "move", tab: "props",
  showCover: false, undo: [], redo: [], assets: [], folder: "src", replacing: false,
  lastMtime: 0, saving: false, dirty: false, saveTimer: null, drag: null, pan: null, space: false,
  activeNote: null, fieldSnap: null,
};
const PREV = {};       // preview key -> {url, rw, ar}
const LAST = {};       // element id -> last preview used (kept on screen while a new one loads)
const PENDING = {};
const NODES = new Map();

const isBg = (e) => e.type === "ghost" || e.type === "panel";
const editable = (e) => !e.locked || (S.tab === "bg" && isBg(e));   // background tab unlocks the backdrop
const TEX = {};                                    // "kind wxh" -> url of a grey texture image
function texUrl(kind, w, h) {
  const k = `${kind} ${w}x${h}`;
  if (TEX[k] === undefined) {
    TEX[k] = null;
    api("GET", `/api/texture/${kind}?w=${w}&h=${h}`).then((r) => { TEX[k] = r.url; refresh(false); }).catch(() => {});
  }
  return TEX[k];
}
function rng(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hashStr(str) { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
function tornPath(e) {                             // ragged clip-path for a torn sheet (preview only)
  const R = rng(hashStr(e.id) + (e.seed || 0)), pts = [], w = e.w, h = e.h;
  const side = (n, f) => { let v = 0; for (let i = 0; i <= n; i++) { v = v * 0.6 + (R() - 0.5) * 9; f(i / n, Math.max(1, 10 + v)); } };
  side(40, (t, d) => pts.push([t * 100, d / h * 100]));
  side(60, (t, d) => pts.push([100 - d / w * 100, t * 100]));
  side(40, (t, d) => pts.push([100 - t * 100, 100 - d / h * 100]));
  side(60, (t, d) => pts.push([d / w * 100, 100 - t * 100]));
  return "polygon(" + pts.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(",") + ")";
}
const TEMPLATES = [
  { name: "叠影色块", blocks: [{ t: "ghost", r: [0.128, 0.125, 0.953, 0.8375], alpha: 80 }, { t: "panel", r: [0.069, 0.167, 0.8875, 0.804], c: 1 }] },
  { name: "满版色纸", blocks: [{ t: "panel", r: [0.05, 0.035, 0.95, 0.965], c: 1 }] },
  { name: "双色错位", blocks: [{ t: "panel", r: [0.06, 0.10, 0.70, 0.62], c: 1 }, { t: "panel", r: [0.32, 0.40, 0.94, 0.90], c: 2 }] },
  { name: "上下分割", blocks: [{ t: "panel", r: [-0.02, -0.02, 1.02, 0.54], c: 1, edge: "torn" }] },
  { name: "竖条", blocks: [{ t: "ghost", r: [0.06, 0.05, 0.94, 0.95], alpha: 70 }, { t: "panel", r: [0.50, -0.01, 0.86, 1.01], c: 1 }] },
  { name: "小窗", blocks: [{ t: "ghost", r: [0.08, 0.07, 0.78, 0.76], alpha: 95 }, { t: "panel", r: [0.22, 0.20, 0.92, 0.88], c: 1 }] },
  { name: "撕纸拼", blocks: [{ t: "panel", r: [0.07, 0.12, 0.90, 0.80], c: 1, edge: "torn" }, { t: "panel", r: [0.34, 0.70, 0.95, 0.93], c: 2, edge: "torn" }] },
  { name: "素纸留白", blocks: [] },
];
const PALETTES = [
  { name: "雾蓝", c: ["#F1ECE5", "#C7D1D9", "#E2E6E8"] },
  { name: "灰绿", c: ["#EEE6DA", "#A4AD9B", "#D8D3C4"] },
  { name: "玫瑰灰", c: ["#F1EBE6", "#C2A596", "#E5D8CF"] },
  { name: "海盐", c: ["#ECEDE8", "#B7CEC8", "#DCE5E1"] },
  { name: "赭石", c: ["#F0E8DC", "#D6B590", "#B98563"] },
  { name: "暮紫", c: ["#EEEAE6", "#B6A8B6", "#3E3A45"] },
  { name: "牛皮纸", c: ["#C9A77C", "#7E6347", "#EFE6D6"], kind: "kraft" },
  { name: "墨色", c: ["#EFEBE4", "#2E2B28", "#9A948C"] },
];
const PAPER_KINDS = [["plain", "素纸"], ["smooth", "光面"], ["rough", "水彩纸"], ["kraft", "牛皮纸"], ["aged", "旧纸"]];
const RATIOS = [["2:3", 1600, 2400], ["9:16", 1350, 2400], ["4:5", 1600, 2000], ["3:4", 1500, 2000], ["1:1", 1600, 1600]];
const TYPE = { ghost: "白层", panel: "底板", print: "照片", cut: "抠图", press: "压印", slot: "贴纸" };
const FOLDER = { src: "我的素材", gen: "Codex 生成", ext: "找来的图", "ext/covers": "专辑封面" };
const ICON = {
  eye: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>',
  eyeOff: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 2l12 12M6.4 4a6.6 6.6 0 0 1 1.6-.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.8 2.3M4.2 5.2A11 11 0 0 0 1.5 8S3.9 12.5 8 12.5c.9 0 1.7-.2 2.4-.5"/></svg>',
  lock: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>',
  unlock: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.6"/></svg>',
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ------------------------------------------------------------------ server & saving
async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {},
                               body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
function toast(msg, err) {
  const t = document.createElement("div");
  t.className = "toast" + (err ? " err" : "");
  t.textContent = msg;
  $("#toasts").appendChild(t);
  setTimeout(() => t.classList.add("out"), err ? 4500 : 2200);
  setTimeout(() => t.remove(), err ? 4900 : 2600);
}
function saveState(st) {
  const el = $("#save");
  el.dataset.state = st;
  el.textContent = { saved: "已保存", dirty: "未保存", saving: "保存中…", error: "保存失败" }[st];
}
const clean = (L) => JSON.parse(JSON.stringify(L, (k, v) => (k.startsWith("_") ? undefined : v)));

function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.dirty = true;
  saveState("dirty");
  S.saveTimer = setTimeout(save, 500);
}
async function save() {
  clearTimeout(S.saveTimer);
  if (!S.L || !S.dirty) return;
  S.saving = true;
  saveState("saving");
  try {
    syncNotePositions();
    const r = await api("PUT", "/api/layout/" + S.name, clean(S.L));
    S.lastMtime = r.mtime;
    S.dirty = false;
    saveState("saved");
  } catch (e) { saveState("error"); toast("保存失败：" + e.message, true); }
  S.saving = false;
}
async function pollDisk() {                       // pick up edits made to the file outside the editor
  if (!S.name || S.saving || S.drag || S.dirty || S.fieldSnap) return;
  try {
    const { mtime } = await api("GET", "/api/mtime/" + S.name);
    if (mtime && S.lastMtime && mtime > S.lastMtime + 0.001) {
      await load(S.name, true);
      toast("文件有新改动，已自动载入");
    }
  } catch (e) { /* server restarting */ }
}
setInterval(pollDisk, 2000);

// ------------------------------------------------------------------ previews & geometry
function prevKey(e) {
  const k = { type: e.type, src: e.src, ops: e.ops, margin: e.margin, seed: e.seed, fade: e.fade, fade_to: e.fade_to, cover: e.cover };
  if (e.type === "panel") k.wh = [Math.round(e.w), Math.round(e.h)];
  if (e.type === "cut" && e.margin) k.w = Math.round(e.w / 20) * 20;
  return JSON.stringify(k);
}
const hasImage = (e) => !(e.type === "ghost" || e.type === "slot" || (e.type === "panel" && !e.src));
function getPrev(e) {
  if (!hasImage(e)) return null;
  const k = prevKey(e);
  if (PREV[k]) { LAST[e.id] = PREV[k]; return PREV[k]; }
  if (!PENDING[k] && !S.drag) {                   // while dragging, keep showing the last preview
    PENDING[k] = api("POST", "/api/preview", clean(e))
      .then((p) => { PREV[k] = p; delete PENDING[k]; refresh(); })
      .catch((err) => { delete PENDING[k]; toast("预览失败：" + err.message, true); });
  }
  return LAST[e.id] || null;
}
function dims(e) {
  if (e.type === "ghost" || e.type === "panel") return [e.w, e.h];
  if (e.type === "slot") return [e.w, e.w];
  const p = getPrev(e);
  if (!p) return [e.w, e.w * 0.75];
  const dw = e.w * p.rw;
  return [dw, dw * p.ar];
}
const isRect = (e) => e.type === "ghost" || e.type === "panel";
const byId = (id) => S.L && S.L.elements.find((e) => e.id === id);
function corners(e) {                             // canvas-space corners of the rotated box
  const [w, h] = dims(e), a = -(e.angle || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
    .map(([x, y]) => [e.x + x * c - y * s, e.y + x * s + y * c]);
}
function hitTest(cx, cy) {                        // topmost element under a canvas point (ignores ghost)
  for (let i = S.L.elements.length - 1; i >= 0; i--) {
    const e = S.L.elements[i];
    if (e.hidden || e.type === "ghost") continue;
    const [w, h] = dims(e), a = (e.angle || 0) * Math.PI / 180;
    const dx = cx - e.x, dy = cy - e.y;
    const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2) return e;
  }
  return null;
}
function label(e) {
  if (!e) return "画布";
  if (e.type === "ghost") return "半透明白层";
  if (e.type === "panel") return e.src ? "底板（图片）" : "色块底板";
  if (e.type === "slot") return "专辑贴纸" + (e.title ? " · " + e.title : "");
  const n = (e.src || e.id).split("/").pop().replace(/\.\w+$/, "");
  const dup = (e.id.match(/#\d+$/) || [""])[0];
  return n + dup;
}
function thumbStyle(e) {
  if (e.type === "ghost") return "background:repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/10px 10px";
  if (e.type === "panel" && !e.src) return `background:${e.color || "#ccc"}`;
  if (e.type === "slot") return e.cover ? `background-image:url('/${e.cover}')` : "";
  const p = LAST[e.id];
  return p ? `background-image:url('${p.url}')` : "";
}

// ------------------------------------------------------------------ canvas (reconciled, no full rebuilds)
function setImg(d, url) {
  if (d._url === url) return;
  d._url = url;
  const pre = new Image();
  pre.onload = () => {
    if (d._url !== url) return;
    let i = d.querySelector("img");
    if (!i) { i = document.createElement("img"); i.draggable = false; d.appendChild(i); }
    i.src = url;
  };
  pre.src = url;
}
function placeNode(d, e) {
  const [w, h] = dims(e), s = S.scale;
  d.style.left = (e.x - w / 2) * s + "px";
  d.style.top = (e.y - h / 2) * s + "px";
  d.style.width = w * s + "px";
  d.style.height = h * s + "px";
  d.style.transform = `rotate(${-(e.angle || 0)}deg)`;
}
function updateNode(d, e) {
  d.className = "el t-" + e.type + (e.locked ? " locked" : "") + (S.sel === e.id ? " is-sel" : "");
  d.style.display = e.hidden ? "none" : "";
  d.style.setProperty("--lift", e.lift ?? 1);
  d.classList.toggle("bg", isBg(e));
  d.classList.toggle("editable", editable(e));
  if (e.type === "ghost" || (e.type === "panel" && !e.src)) {
    if (d._sig !== "fill") { d._sig = "fill"; d._url = null; d.innerHTML = '<div class="fill"></div>'; }
    const f = d.firstChild;
    if (e.type === "ghost") {
      const [r, g, b] = (e.color || "#FFFFFF").match(/\w\w/g).map((x) => parseInt(x, 16));
      f.style.background = `rgba(${r},${g},${b},${(e.alpha ?? 80) / 255})`;
      f.style.setProperty("--texop", 0);
    } else {
      f.style.background = e.color || "#ccc";
      const t = texUrl("plain", 600, 600);
      f.style.setProperty("--tex", t ? `url('${t}')` : "none");
      f.style.setProperty("--texop", Math.min(1, 0.55 * (e.depth ?? 1)));
    }
    f.style.clipPath = e.edge === "torn" ? tornPath(e) : "";
    d.classList.toggle("torn", e.edge === "torn");
  } else if (e.type === "slot") {
    const sig = S.showCover && e.cover ? "cover:" + e.cover : "label:" + e.title;
    if (d._sig !== sig) {
      d._sig = sig; d._url = null;
      d.innerHTML = S.showCover && e.cover ? `<img draggable="false" src="/${esc(e.cover)}">`
        : `<span class="slot-label">♪ 专辑贴纸<br>${esc(e.title || "")}</span>`;
    }
  } else if (hasImage(e)) {
    if (d._sig) { d._sig = null; d.innerHTML = ""; }
    d.classList.remove("torn");
    const p = getPrev(e);
    if (p) setImg(d, p.url);
  } else if (d.firstChild) { d.innerHTML = ""; d._url = null; }
  placeNode(d, e);
}
function syncStage() {
  const [W, H] = S.L.canvas;
  board.style.width = W * S.scale + "px";
  board.style.height = H * S.scale + "px";
  const ps = S.L.paper_style || {}, kind = ps.kind || "plain";
  const vig = ps.vignette ?? 0.07, aged = kind === "aged";
  stage.style.background = `radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 45%, rgba(${aged ? "110,80,40" : "60,45,35"},${Math.min(0.6, vig * (aged ? 4 : 2.2))}) 120%), ${S.L.paper || "#EFEBE4"}`;
  const t = texUrl(kind, Math.round(W / 2), Math.round(H / 2));
  stage.style.setProperty("--ptex", t ? `url('${t}')` : "none");
  stage.style.setProperty("--ptexop", Math.min(1, 0.6 * (ps.grain ?? 1)));
  stage.classList.toggle("note-mode", S.mode === "note");
  stage.classList.toggle("bg-mode", S.tab === "bg");
  const seen = new Set();
  S.L.elements.forEach((e, i) => {
    let d = NODES.get(e.id);
    if (!d) { d = document.createElement("div"); d.dataset.id = e.id; NODES.set(e.id, d); }
    updateNode(d, e);
    if (stage.children[i] !== d) stage.insertBefore(d, stage.children[i] || null);
    seen.add(e.id);
  });
  for (const [id, d] of NODES) if (!seen.has(id)) { d.remove(); NODES.delete(id); }
}
function drawOverlay() {
  if (!S.L) return;
  const e = S.sel && byId(S.sel), s = S.scale;
  const ftb = $("#ftb");
  if (!e || e.hidden) { selbox.hidden = true; ftb.hidden = true; }
  else {
    const [w, h] = dims(e);
    selbox.hidden = false;
    selbox.style.left = (e.x - w / 2) * s + "px";
    selbox.style.top = (e.y - h / 2) * s + "px";
    selbox.style.width = w * s + "px";
    selbox.style.height = h * s + "px";
    selbox.style.transform = `rotate(${-(e.angle || 0)}deg)`;
    selbox.classList.toggle("norot", isRect(e));
    selbox.classList.toggle("dragging", !!S.drag);
    const ed = editable(e);
    selbox.classList.toggle("is-locked", !ed);
    selbox.style.borderStyle = ed ? "solid" : "dashed";
    selbox.querySelectorAll(".h").forEach((hd) => { hd.style.display = ed ? "" : "none"; });
    ftb.hidden = !!S.drag || S.mode === "note";
    if (!ftb.hidden) {
      const cs = corners(e), xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
      const top = Math.min(...ys) * s - (isRect(e) ? 12 : 52);
      const below = top < 40;
      ftb.style.left = Math.max(150, Math.min(board.clientWidth - 150, (Math.min(...xs) + Math.max(...xs)) / 2 * s)) + "px";
      ftb.style.top = (below ? Math.max(...ys) * s + 14 : top) + "px";
      ftb.style.transform = below ? "translate(-50%, 0)" : "translate(-50%, -100%)";
      ftb.querySelector('[data-a="replace"]').hidden = e.src === undefined;
    }
  }
  drawPins();
}
function refresh(full = true) {
  if (!S.L) return;
  syncStage();
  drawOverlay();
  if (full) drawSide();
  $("#btnCover").hidden = !S.L.elements.some((e) => e.type === "slot");
  $("#zoomVal").textContent = Math.round(S.scale * 100) + "%";
  const open = (S.L.notes || []).filter((n) => !n.done).length;
  $("#noteBadge").hidden = !open;
  $("#noteBadge").textContent = open;
}
function live(e) {                                // cheap update while dragging / sliding
  const d = NODES.get(e.id);
  if (d) updateNode(d, e);
  drawOverlay();
  fillFields(e);
}

// ------------------------------------------------------------------ notes (pins)
function notePos(n) {
  const t = n.target && byId(n.target);
  if (t && n.rel) return [t.x + n.rel[0], t.y + n.rel[1]];
  return [n.x, n.y];
}
function syncNotePositions() { (S.L.notes || []).forEach((n) => { [n.x, n.y] = notePos(n).map(Math.round); }); }
function drawPins() {
  const box = $("#pins");
  box.innerHTML = "";
  (S.L.notes || []).forEach((n, i) => {
    const [x, y] = notePos(n);
    const p = document.createElement("div");
    p.className = "pin" + (n.done ? " done" : "") + (S.activeNote === n.id ? " active" : "");
    p.textContent = i + 1;
    p.style.left = x * S.scale + "px";
    p.style.top = y * S.scale + "px";
    p.dataset.note = n.id;
    p.title = n.text || "(空)";
    box.appendChild(p);
  });
}
$("#pins").addEventListener("pointerdown", (ev) => {
  const p = ev.target.closest(".pin");
  if (p) { ev.preventDefault(); ev.stopPropagation(); openNote(p.dataset.note); }
});
function openNote(id) {
  const n = S.L.notes.find((q) => q.id === id);
  if (!n) return;
  S.activeNote = id;
  const i = S.L.notes.indexOf(n) + 1;
  $("#npTitle").textContent = `备注 ${i} · ${label(byId(n.target))}`;
  $("#npText").value = n.text || "";
  $("#npDone").checked = !!n.done;
  $("#npReply").hidden = !n.reply;
  $("#npReply").innerHTML = n.reply ? `<b>Claude</b>${esc(n.reply)}` : "";
  const pop = $("#notepop");
  pop.hidden = false;
  const r = board.getBoundingClientRect();
  const [x, y] = notePos(n);
  const px = r.left + x * S.scale, py = r.top + y * S.scale;
  const left = px + 300 + 24 < window.innerWidth - 300 ? px + 24 : px - 314;
  pop.style.left = Math.max(8, left) + "px";
  pop.style.top = Math.min(window.innerHeight - 190, Math.max(58, py - 30)) + "px";
  $("#npText").focus();
  drawPins();
  if (S.tab === "notes") drawSide();
}
function closeNote() {
  const n = S.L && S.L.notes.find((q) => q.id === S.activeNote);
  if (n && !(n.text || "").trim()) { S.L.notes = S.L.notes.filter((q) => q !== n); scheduleSave(); }
  S.activeNote = null;
  $("#notepop").hidden = true;
  if (S.L) refresh();
}
$("#npText").addEventListener("input", () => {
  const n = S.L.notes.find((q) => q.id === S.activeNote);
  if (n) { n.text = $("#npText").value; n.edited = new Date().toISOString(); scheduleSave(); if (S.tab === "notes") drawSide(); }
});
$("#npDone").addEventListener("change", () => {
  const n = S.L.notes.find((q) => q.id === S.activeNote);
  if (n) { n.done = $("#npDone").checked; scheduleSave(); refresh(); }
});
$("#npDelete").addEventListener("click", () => {
  pushUndo();
  S.L.notes = S.L.notes.filter((q) => q.id !== S.activeNote);
  S.activeNote = null; $("#notepop").hidden = true;
  scheduleSave(); refresh();
});
$("#npClose").addEventListener("click", closeNote);
function addNote(cx, cy) {
  const t = hitTest(cx, cy);
  pushUndo();
  const n = { id: "n" + Date.now().toString(36), x: Math.round(cx), y: Math.round(cy), target: t ? t.id : null,
              rel: t ? [Math.round(cx - t.x), Math.round(cy - t.y)] : null, text: "", done: false,
              created: new Date().toISOString() };
  S.L.notes = S.L.notes || [];
  S.L.notes.push(n);
  setMode("move");
  refresh();
  openNote(n.id);
}

// ------------------------------------------------------------------ undo
function snapshot() { return JSON.stringify(clean({ e: S.L.elements, n: S.L.notes, p: S.L.paper, g: S.L.grade, ps: S.L.paper_style, cv: S.L.canvas })); }
function pushUndo(snap) { S.undo.push(snap || snapshot()); if (S.undo.length > 200) S.undo.shift(); S.redo = []; updUndo(); }
function restore(snap) { const o = JSON.parse(snap); S.L.elements = o.e; S.L.notes = o.n || []; S.L.paper = o.p; S.L.grade = o.g; S.L.paper_style = o.ps; if (o.cv) S.L.canvas = o.cv; if (S.sel && !byId(S.sel)) S.sel = null; }
function doUndo() { if (!S.undo.length) return; S.redo.push(snapshot()); restore(S.undo.pop()); scheduleSave(); refresh(); updUndo(); }
function doRedo() { if (!S.redo.length) return; S.undo.push(snapshot()); restore(S.redo.pop()); scheduleSave(); refresh(); updUndo(); }
function updUndo() { $("#btnUndo").disabled = !S.undo.length; $("#btnRedo").disabled = !S.redo.length; }
function change(fn) { pushUndo(); fn(); scheduleSave(); refresh(); }

// ------------------------------------------------------------------ selection, tools, zoom
function select(id) {
  if (S.sel === id) return;
  S.sel = id;
  if (S.replacing && !id) setReplacing(false);
  refresh();
}
function setMode(m) {
  S.mode = m;
  document.querySelectorAll("#tools button").forEach((b) => b.classList.toggle("on", b.dataset.tool === m));
  stage.classList.toggle("note-mode", m === "note");
  $("#modeHint").hidden = m !== "note";
  drawOverlay();
}
document.querySelectorAll("#tools button").forEach((b) => { b.onclick = () => setMode(b.dataset.tool); });
function setTab(t) {
  S.tab = t;
  if (t === "bg" && S.sel && byId(S.sel) && !isBg(byId(S.sel))) S.sel = null;
  if (S.L) refresh(false);
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  drawSide();
}
document.querySelectorAll("#tabs button").forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });

function setScale(s, anchorX, anchorY) {          // anchor = client point that should stay put
  s = Math.max(0.08, Math.min(2, s));
  const r = board.getBoundingClientRect();
  const ax = anchorX ?? (vp.getBoundingClientRect().left + vp.clientWidth / 2);
  const ay = anchorY ?? (vp.getBoundingClientRect().top + vp.clientHeight / 2);
  const cx = (ax - r.left) / S.scale, cy = (ay - r.top) / S.scale;
  S.scale = s;
  refresh(false);
  const r2 = board.getBoundingClientRect();
  vp.scrollLeft += r2.left + cx * s - ax;
  vp.scrollTop += r2.top + cy * s - ay;
  if (!$("#notepop").hidden) $("#notepop").hidden = true, S.activeNote = null, drawPins();
}
function fit() {
  if (!S.L) return;
  S.fitMode = true;
  const s = Math.min((vp.clientHeight - 72) / S.L.canvas[1], (vp.clientWidth - 72) / S.L.canvas[0]);
  S.scale = Math.max(0.08, Math.min(1, s));
  refresh(false);
  vp.scrollTop = 0; vp.scrollLeft = 0;
}
$("#zoomIn").onclick = () => { S.fitMode = false; setScale(S.scale * 1.25); };
$("#zoomOut").onclick = () => { S.fitMode = false; setScale(S.scale / 1.25); };
$("#zoomVal").onclick = fit;
vp.addEventListener("wheel", (ev) => {
  if (!(ev.ctrlKey || ev.metaKey) || !S.L) return;
  ev.preventDefault();
  S.fitMode = false;
  setScale(S.scale * Math.exp(-ev.deltaY * 0.0022), ev.clientX, ev.clientY);
}, { passive: false });
window.addEventListener("resize", () => { if (S.L && S.fitMode) fit(); else if (S.L) drawOverlay(); });

// ------------------------------------------------------------------ pointer interaction
function toCanvas(ev) {
  const r = board.getBoundingClientRect();
  return [(ev.clientX - r.left) / S.scale, (ev.clientY - r.top) / S.scale];
}
function hud(ev, text) {
  const h = $("#hud");
  if (!text) { h.hidden = true; return; }
  h.hidden = false;
  h.textContent = text;
  h.style.left = ev.clientX + 16 + "px";
  h.style.top = ev.clientY + 18 + "px";
}
vp.addEventListener("pointerdown", (ev) => {
  if (!S.L || ev.target.closest("#ftb, .pin, #selbox .h")) return;
  if (ev.button === 1 || (ev.button === 0 && S.space)) {          // pan
    ev.preventDefault();
    S.pan = { x: ev.clientX, y: ev.clientY, sl: vp.scrollLeft, st: vp.scrollTop };
    vp.classList.add("panning");
    vp.setPointerCapture(ev.pointerId);
    return;
  }
  if (ev.button !== 0) return;
  if (!$("#notepop").hidden) closeNote();
  const [cx, cy] = toCanvas(ev);
  const [W, H] = S.L.canvas;
  if (S.mode === "note") {
    ev.preventDefault();
    if (cx >= 0 && cy >= 0 && cx <= W && cy <= H) addNote(cx, cy);
    return;
  }
  const d = ev.target.closest(".el");
  if (!d) { select(null); return; }
  ev.preventDefault();
  const e = byId(d.dataset.id);
  select(e.id);
  S.drag = { kind: "move", id: e.id, snap: snapshot(), sx: cx, sy: cy, ox: e.x, oy: e.y,
             px: ev.clientX, py: ev.clientY, moved: false };
  vp.setPointerCapture(ev.pointerId);
});
selbox.addEventListener("pointerdown", (ev) => {
  const h = ev.target.dataset.h, e = S.sel && byId(S.sel);
  if (!h || !e || !editable(e) || ev.button !== 0) return;
  ev.preventDefault(); ev.stopPropagation();
  const [cx, cy] = toCanvas(ev);
  const [w, hh] = dims(e);
  S.drag = { kind: h, id: e.id, snap: snapshot(), w0: e.w, h0: e.h, a0: e.angle || 0,
             r0: Math.atan2(cy - e.y, cx - e.x), d0: Math.hypot(cx - e.x, cy - e.y) || 1,
             // fixed opposite corner for rect resize
             fx: e.x - (h.includes("w") ? -1 : 1) * w / 2, fy: e.y - (h.includes("n") ? -1 : 1) * hh / 2,
             px: ev.clientX, py: ev.clientY, moved: true };
  vp.setPointerCapture(ev.pointerId);
  drawOverlay();
});
let raf = 0, lastEv = null;
vp.addEventListener("pointermove", (ev) => {
  if (S.pan) {
    vp.scrollLeft = S.pan.sl - (ev.clientX - S.pan.x);
    vp.scrollTop = S.pan.st - (ev.clientY - S.pan.y);
    return;
  }
  if (!S.drag) return;
  lastEv = ev;
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; dragStep(lastEv); });
});
function snapMove(e, D, ev) {
  const [W, H] = S.L.canvas, tol = 6 / S.scale;
  let gx = null, gy = null;
  if (!ev.altKey) {
    const xs = [W / 2], ys = [H / 2];
    S.L.elements.forEach((o) => { if (o.id !== e.id && !o.hidden && o.type !== "ghost") { xs.push(o.x); ys.push(o.y); } });
    let bx = tol, by = tol;
    xs.forEach((x) => { if (Math.abs(e.x - x) < bx) { bx = Math.abs(e.x - x); gx = x; } });
    ys.forEach((y) => { if (Math.abs(e.y - y) < by) { by = Math.abs(e.y - y); gy = y; } });
    if (gx !== null) e.x = Math.round(gx);
    if (gy !== null) e.y = Math.round(gy);
  }
  const gv = $("#guideV"), gh = $("#guideH");
  gv.hidden = gx === null; gh.hidden = gy === null;
  if (gx !== null) gv.style.left = gx * S.scale + "px";
  if (gy !== null) gh.style.top = gy * S.scale + "px";
}
function dragStep(ev) {
  const D = S.drag;
  if (!D) return;
  const e = byId(D.id);
  if (!e) return;
  const [cx, cy] = toCanvas(ev);
  if (D.kind === "move") {
    if (!D.moved && Math.hypot(ev.clientX - D.px, ev.clientY - D.py) < 3) return;
    if (!D.moved) { D.moved = true; drawOverlay(); }
    let dx = cx - D.sx, dy = cy - D.sy;
    if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    e.x = Math.round(D.ox + dx);
    e.y = Math.round(D.oy + dy);
    snapMove(e, D, ev);
    hud(ev, `x ${e.x} · y ${e.y}`);
  } else if (D.kind === "rot") {
    let a = D.a0 - (Math.atan2(cy - e.y, cx - e.x) - D.r0) * 180 / Math.PI;
    a = ((a + 540) % 360) - 180;
    e.angle = ev.shiftKey ? Math.round(a / 15) * 15 : Math.round(a * 2) / 2;
    hud(ev, `${e.angle}°`);
  } else if (isRect(e)) {
    const x0 = Math.min(D.fx, cx), x1 = Math.max(D.fx, cx), y0 = Math.min(D.fy, cy), y1 = Math.max(D.fy, cy);
    e.w = Math.max(40, Math.round(x1 - x0)); e.h = Math.max(40, Math.round(y1 - y0));
    e.x = Math.round((x0 + x1) / 2); e.y = Math.round((y0 + y1) / 2);
    hud(ev, `${e.w} × ${e.h}`);
  } else {
    e.w = Math.max(30, Math.round(D.w0 * Math.hypot(cx - e.x, cy - e.y) / D.d0));
    hud(ev, `宽 ${e.w}`);
  }
  live(e);
}
function endDrag(ev) {
  if (S.pan) { S.pan = null; vp.classList.remove("panning"); return; }
  const D = S.drag;
  if (!D) return;
  if (raf) { cancelAnimationFrame(raf); raf = 0; if (lastEv) dragStep(lastEv); }
  S.drag = null;
  hud(ev, null);
  $("#guideV").hidden = $("#guideH").hidden = true;
  if (D.moved) { pushUndo(D.snap); scheduleSave(); }
  refresh();
}
vp.addEventListener("pointerup", endDrag);
vp.addEventListener("pointercancel", endDrag);

// ------------------------------------------------------------------ keyboard
document.addEventListener("keydown", (ev) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (ev.key === "Escape") {
    if (!$("#modal").hidden) { $("#modal").hidden = true; return; }
    if (!$("#notepop").hidden) { closeNote(); return; }
    if (typing) { document.activeElement.blur(); return; }
    if (S.replacing) { setReplacing(false); return; }
    if (S.mode === "note") { setMode("move"); return; }
    select(null); return;
  }
  if (typing) return;
  const k = ev.key.toLowerCase(), mod = ev.ctrlKey || ev.metaKey;
  if (ev.code === "Space") { ev.preventDefault(); if (!S.space) { S.space = true; vp.classList.add("space"); } return; }
  if (mod && k === "z" && ev.shiftKey || mod && k === "y") { ev.preventDefault(); doRedo(); return; }
  if (mod && k === "z") { ev.preventDefault(); doUndo(); return; }
  if (mod && k === "0") { ev.preventDefault(); fit(); return; }
  if (mod && (k === "=" || k === "+")) { ev.preventDefault(); S.fitMode = false; setScale(S.scale * 1.25); return; }
  if (mod && k === "-") { ev.preventDefault(); S.fitMode = false; setScale(S.scale / 1.25); return; }
  if (!mod && k === "n") { setMode(S.mode === "note" ? "move" : "note"); return; }
  if (!mod && k === "v") { setMode("move"); return; }
  const e = S.sel && byId(S.sel);
  if (!e) return;
  if (mod && k === "d") { ev.preventDefault(); duplicate(e.id); return; }
  if (!editable(e)) return;
  if (ev.key === "Delete" || ev.key === "Backspace") { ev.preventDefault(); removeEl(e.id); return; }
  if (ev.key === "[") { order(e.id, -1); return; }
  if (ev.key === "]") { order(e.id, 1); return; }
  const step = ev.shiftKey ? 10 : 2;
  const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
  if (mv) {
    ev.preventDefault();
    if (!ev.repeat || !S.keySnap) { S.keySnap = snapshot(); pushUndo(S.keySnap); }
    e.x += mv[0]; e.y += mv[1];
    live(e); scheduleSave();
  }
});
document.addEventListener("keyup", (ev) => {
  if (ev.code === "Space") { S.space = false; vp.classList.remove("space"); }
  if (ev.key.startsWith("Arrow")) S.keySnap = null;
});

// ------------------------------------------------------------------ element operations
function uniqueId(base) {
  let id = base, n = 2;
  while (S.L.elements.some((e) => e.id === id)) id = `${base}#${n++}`;
  return id;
}
function removeEl(id) {
  change(() => {
    S.L.elements = S.L.elements.filter((e) => e.id !== id);
    (S.L.notes || []).forEach((n) => { if (n.target === id) { [n.x, n.y] = notePos(n); n.target = null; n.rel = null; } });
    S.sel = null;
  });
  toast("已删除 · Ctrl+Z 撤销");
}
function order(id, dir) {                         // dir: -1 down, 1 up, -99 bottom, 99 top
  change(() => {
    const a = S.L.elements, i = a.findIndex((e) => e.id === id);
    const [e] = a.splice(i, 1);
    const j = dir === 99 ? a.length : dir === -99 ? 0 : Math.max(0, Math.min(a.length, i + dir));
    a.splice(j, 0, e);
  });
}
function duplicate(id) {
  const e = byId(id);
  change(() => {
    const c = JSON.parse(JSON.stringify(clean(e)));
    c.id = uniqueId(e.id.replace(/#\d+$/, ""));
    c.x += 40; c.y += 40; c.locked = false;
    S.L.elements.splice(S.L.elements.indexOf(e) + 1, 0, c);
    S.sel = c.id;
  });
}
function visibleCenter() {
  const r = board.getBoundingClientRect(), v = vp.getBoundingClientRect();
  const [W, H] = S.L.canvas;
  const cx = ((Math.max(r.left, v.left) + Math.min(r.right, v.right)) / 2 - r.left) / S.scale;
  const cy = ((Math.max(r.top, v.top) + Math.min(r.bottom, v.bottom)) / 2 - r.top) / S.scale;
  return [Math.round(Math.max(0, Math.min(W, cx))), Math.round(Math.max(0, Math.min(H, cy)))];
}
function addAsset(a, at) {
  const e0 = S.sel && byId(S.sel);
  if (S.replacing && e0 && e0.src !== undefined) {
    change(() => { e0.src = a.path; if (e0.type === "print" || e0.type === "press") e0.ops = []; });
    setReplacing(false);
    toast("已替换素材");
    return;
  }
  const [x, y] = at || visibleCenter();
  const type = a.alpha ? "cut" : "print";
  const base = type + ":" + a.path.split("/").pop().replace(/\.\w+$/, "");
  const e = { id: uniqueId(base), type, src: a.path, x, y, w: 480, angle: 0, lift: type === "cut" ? 0.7 : 1.0 };
  if (type === "cut") { e.margin = 0; e.seed = 0; } else e.ops = [];
  change(() => { S.L.elements.push(e); S.sel = e.id; });
}
function setReplacing(on) {
  S.replacing = on;
  if (on) setTab("assets"); else if (S.tab === "assets") drawSide();
}
// ---- uploads: the user's own photos and pieces go into src/ ("我的素材")
const hasFiles = (ev) => [...(ev.dataTransfer?.types || [])].includes("Files");
async function uploadFiles(files, at) {
  const imgs = [...files].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(f.name));
  if (!imgs.length) { toast("只能上传图片文件", true); return []; }
  const done = [];
  for (const f of imgs) {
    const t = toastSticky(`上传中：${f.name}`);
    try {
      const r = await fetch("/api/upload?name=" + encodeURIComponent(f.name), { method: "POST", body: f });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      S.assets = S.assets.filter((q) => q.path !== j.path).concat([j]);
      done.push(j);
    } catch (e) { toast(`${f.name} 上传失败：${e.message}`, true); }
    t.remove();
  }
  if (!done.length) return done;
  S.folder = "src";
  S.fresh = new Set(done.map((a) => a.path));
  if (at) done.forEach((a, i) => addAsset(a, [at[0] + i * 40, at[1] + i * 40]));
  else if (S.replacing) addAsset(done[0]);
  toast(at ? `已上传并放上画布（${done.length} 张）` : `已上传到「我的素材」（${done.length} 张）`);
  if (S.tab === "assets") drawSide();
  return done;
}
function toastSticky(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  $("#toasts").appendChild(t);
  return t;
}
// dropping a file anywhere else must not make the browser open it
window.addEventListener("dragover", (ev) => { if (hasFiles(ev)) ev.preventDefault(); });
window.addEventListener("drop", (ev) => { if (hasFiles(ev)) ev.preventDefault(); });
vp.addEventListener("dragover", (ev) => {
  if (ev.dataTransfer.types.includes("text/x-asset") || hasFiles(ev)) { ev.preventDefault(); ev.dataTransfer.dropEffect = "copy"; vp.classList.add("dropping"); }
});
vp.addEventListener("dragleave", (ev) => { if (!vp.contains(ev.relatedTarget)) vp.classList.remove("dropping"); });
vp.addEventListener("drop", (ev) => {
  vp.classList.remove("dropping");
  if (hasFiles(ev) && ev.dataTransfer.files.length) {
    ev.preventDefault();
    const [cx, cy] = toCanvas(ev);
    S.replacing = false;
    uploadFiles(ev.dataTransfer.files, [Math.round(cx), Math.round(cy)]);
    return;
  }
  const p = ev.dataTransfer.getData("text/x-asset");
  if (!p) return;
  ev.preventDefault();
  const a = S.assets.find((q) => q.path === p);
  if (!a) return;
  const [cx, cy] = toCanvas(ev);
  S.replacing = false;
  addAsset(a, [Math.round(cx), Math.round(cy)]);
});

// floating toolbar
$("#ftb").addEventListener("pointerdown", (ev) => ev.stopPropagation());
$("#ftb").addEventListener("click", (ev) => {
  const a = ev.target.dataset.a, e = S.sel && byId(S.sel);
  if (!a || !e) return;
  if (a === "dup") duplicate(e.id);
  else if (a === "up") order(e.id, 1);
  else if (a === "down") order(e.id, -1);
  else if (a === "replace") setReplacing(!S.replacing);
  else if (a === "del") { if (!editable(e)) toast("先在图层里解锁再删除"); else removeEl(e.id); }
  else if (a === "note") {
    const cs = corners(e);
    const top = cs.reduce((m, p) => (p[1] < m[1] ? p : m));
    addNote(Math.round((top[0] + e.x) / 2), Math.round(top[1] + (e.y - top[1]) * 0.25));
  }
});

// ------------------------------------------------------------------ side panel
function drawSide() {
  if (!S.L) return;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === S.tab));
  ({ props: drawProps, bg: drawBg, assets: drawAssets, layers: drawLayers, notes: drawNotes })[S.tab]();
}
function slider(key, name, min, max, step, val, unit = "") {
  return `<div class="field"><div class="fl"><span>${name}</span><span><input class="nv" type="number" data-k="${key}" step="${step}" value="${val ?? ""}">${unit}</span></div>
    <input type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${val ?? 0}"></div>`;
}
function fillFields(e) {                          // reflect live values without rebuilding the panel
  if (S.tab !== "props") return;
  ["x", "y", "w", "h", "angle"].forEach((k) => {
    $("#panel").querySelectorAll(`[data-k="${k}"]`).forEach((inp) => { if (document.activeElement !== inp) inp.value = e[k]; });
  });
}
const CHEAP = new Set(["x", "y", "w", "h", "angle", "lift", "alpha", "depth", "grain", "vignette"]);   // safe to apply on every slider tick
function bindFields(box, target, setter) {
  box.querySelectorAll("[data-k]").forEach((inp) => {
    const k = inp.dataset.k;
    const parse = () => (inp.type === "number" || inp.type === "range" ? +inp.value : inp.value);
    const apply = (v) => {
      setter(k, v);
      box.querySelectorAll(`[data-k="${k}"]`).forEach((o) => { if (o !== inp) o.value = v; });
    };
    if (inp.type === "range" && CHEAP.has(k)) {
      inp.addEventListener("input", () => {
        if (!S.fieldSnap) S.fieldSnap = snapshot();
        apply(parse());
        if (target) live(target); else refresh(false);
      });
    }
    inp.addEventListener("change", () => {
      let v = parse();
      if (k === "ops") { try { v = JSON.parse(inp.value); } catch (err) { toast("图像处理参数不是合法的 JSON", true); return; } }
      if (inp.type === "number" && inp.value === "") return;
      pushUndo(S.fieldSnap || snapshot());
      S.fieldSnap = null;
      apply(v);
      scheduleSave();
      if (target) live(target);
      refresh(!(inp.type === "range" || inp.type === "number"));
    });
  });
}
function drawProps() {
  const box = $("#panel");
  const e = S.sel && byId(S.sel);
  if (!e) {
    const g = S.L.grade || {};
    box.innerHTML = `
      <div class="sec"><div class="sec-t">整张设置</div>
        <div class="colorrow"><span>纸色</span><input type="color" data-k="paper" value="${esc(S.L.paper)}"><input type="text" data-k="paper" value="${esc(S.L.paper)}"></div>
        <div class="colorrow"><span>暗部色</span><input type="color" data-k="shadows" value="${esc(g.shadows || "#3A3030")}"></div>
        <div class="colorrow"><span>亮部色</span><input type="color" data-k="highlights" value="${esc(g.highlights || "#FFF6EA")}"></div>
        ${slider("amt", "调色量", 0, 0.3, 0.01, g.amt ?? 0.1)}
        <div class="hint">画布 ${S.L.canvas[0]} × ${S.L.canvas[1]} · 调色和纸纹只在「渲染成品」里出现</div>
      </div>
      <div class="sec"><div class="sec-t">还没选中东西</div>
        <div class="hint">在画布上点一张图来调整它，或者去「素材」加新图。</div></div>
      <div class="sec"><div class="sec-t">快捷键</div><div class="keys">
        <kbd>拖动</kbd><span>移动（Shift 锁定方向，Alt 关吸附）</span>
        <kbd>角上方块</kbd><span>缩放</span>
        <kbd>⟳ 圆点</kbd><span>旋转（Shift 每次 15°）</span>
        <kbd>方向键</kbd><span>微调 2px（Shift 10px）</span>
        <kbd>Ctrl+D</kbd><span>复制</span>
        <kbd>[ ]</kbd><span>下移 / 上移一层</span>
        <kbd>Delete</kbd><span>删除</span>
        <kbd>N</kbd><span>备注模式</span>
        <kbd>Ctrl+滚轮</kbd><span>缩放视图（Ctrl+0 适应）</span>
        <kbd>空格+拖动</kbd><span>平移视图</span>
        <kbd>Ctrl+Z</kbd><span>撤销（Ctrl+Shift+Z 重做）</span>
      </div></div>`;
    bindFields(box, null, (k, v) => {
      if (k === "paper") S.L.paper = v;
      else { S.L.grade = S.L.grade || {}; S.L.grade[k] = v; }
    });
    return;
  }
  const [W] = S.L.canvas;
  let h = `<div class="card-head"><div class="th" style="${thumbStyle(e)}"></div><div>
      <div class="nm">${esc(label(e))}</div>
      <div><span class="chip">${TYPE[e.type]}</span>${e.locked ? ' <span class="chip">已锁定</span>' : ""}</div></div></div>`;
  if (["print", "cut", "press"].includes(e.type)) {
    h += `<div class="field"><div class="fl"><span>贴法</span></div><div class="seg full" id="typeSeg">
      <button data-t="print" class="${e.type === "print" ? "on" : ""}" title="矩形照片 / 画作，带白边阴影">照片</button>
      <button data-t="cut" class="${e.type === "cut" ? "on" : ""}" title="透明底抠图，沿轮廓投影">抠图</button>
      <button data-t="press" class="${e.type === "press" ? "on" : ""}" title="像印在纸里（正片叠底）">压印</button></div></div>`;
  }
  if (isRect(e)) {
    h += `<div class="row2 field"><label>宽 <input type="number" data-k="w" value="${e.w}"></label><label>高 <input type="number" data-k="h" value="${e.h}"></label></div>`;
  } else {
    h += slider("w", "大小", 40, W, 1, e.w, "px");
    if (e.type !== "slot") h += slider("angle", "角度", -180, 180, 0.5, e.angle || 0, "°");
  }
  if (e.type === "print" || e.type === "cut") h += slider("lift", "阴影（离纸高度）", 0, 2, 0.05, e.lift ?? 1);
  if (e.type === "cut") h += slider("margin", "剪纸白边", 0, 30, 1, e.margin || 0, "px");
  if (e.type === "ghost") h += slider("alpha", "不透明度", 0, 255, 1, e.alpha ?? 80);
  if (e.type === "panel" && !e.src) h += `<div class="colorrow"><span>颜色</span><input type="color" data-k="color" value="${esc(e.color)}"><input type="text" data-k="color" value="${esc(e.color)}"></div>`;
  if (e.type === "panel" && e.src) h += slider("fade", "褪色", 0, 1, 0.02, e.fade ?? 0);
  if (isBg(e)) h += `<div class="hint" style="margin:-2px 0 10px">背景色块在「背景」标签里调更方便：模板、配色、纸张都在那里。</div>`;
  if (e.type === "slot") h += `<div class="field"><div class="fl">歌名</div><input class="txt" type="text" data-k="title" value="${esc(e.title)}"></div>
      <div class="field"><div class="fl">歌手</div><input class="txt" type="text" data-k="artist" value="${esc(e.artist)}"></div>`;
  h += `<div class="row2 field"><label>X <input type="number" data-k="x" value="${e.x}"></label><label>Y <input type="number" data-k="y" value="${e.y}"></label></div>`;
  h += `<div class="sec"><div class="btnrow">
      <button data-b="top" title="放到最上面">置顶</button><button data-b="bottom" title="放到最下面">置底</button>
      <button data-b="lock">${e.locked ? "解锁" : "锁定"}</button></div>
    <div class="btnrow" style="margin-top:6px">
      <button data-b="dup">复制</button>${e.src !== undefined ? `<button data-b="replace">${S.replacing ? "取消替换" : "替换素材"}</button>` : ""}
      <button data-b="del" class="danger">删除</button></div></div>`;
  const adv = [];
  if (e.src !== undefined) adv.push(`<div class="hint" style="margin:6px 0">文件：${esc(e.src)}</div>`);
  if (e.type === "cut") adv.push(`<div class="row2 field"><label>白边形状 <input type="number" data-k="seed" value="${e.seed ?? 0}"></label><span></span></div>`);
  if (e.ops) adv.push(`<div class="hint">图像处理（裁切 / 调色 / 边框），改完点别处生效</div><textarea class="code" data-k="ops">${esc(JSON.stringify(e.ops))}</textarea>`);
  if (adv.length) h += `<details><summary>高级</summary>${adv.join("")}</details>`;
  box.innerHTML = h;
  bindFields(box, e, (k, v) => { e[k] = v; });
  box.querySelectorAll("#typeSeg button").forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.t;
    if (v === e.type) return;
    change(() => {
      e.type = v;
      if (v === "cut") { e.margin ??= 0; e.seed ??= 0; e.lift ??= 0.7; } else { e.ops ??= []; }
    });
  }));
  box.querySelectorAll("[data-b]").forEach((b) => b.addEventListener("click", () => {
    const a = b.dataset.b;
    if (a === "top") order(e.id, 99);
    else if (a === "bottom") order(e.id, -99);
    else if (a === "lock") change(() => { e.locked = !e.locked; });
    else if (a === "dup") duplicate(e.id);
    else if (a === "del") removeEl(e.id);
    else if (a === "replace") setReplacing(!S.replacing);
  }));
}
// background: templates, colours, paper, blocks
function bgBlocks() { return S.L.elements.filter(isBg); }
function blockName(e) {
  const panels = S.L.elements.filter((q) => q.type === "panel"), ghosts = S.L.elements.filter((q) => q.type === "ghost");
  if (e.type === "ghost") return "白色叠影" + (ghosts.length > 1 ? " " + (ghosts.indexOf(e) + 1) : "");
  return (e.src ? "图片底板" : "色块") + (panels.length > 1 ? " " + (panels.indexOf(e) + 1) : "");
}
function mix(a, b, t) {
  const pa = a.match(/\w\w/g).map((x) => parseInt(x, 16)), pb = b.match(/\w\w/g).map((x) => parseInt(x, 16));
  return "#" + pa.map((v, i) => Math.round(v * (1 - t) + pb[i] * t).toString(16).padStart(2, "0")).join("").toUpperCase();
}
function applyTemplate(T) {
  const [W, H] = S.L.canvas;
  const panels = S.L.elements.filter((e) => e.type === "panel" && !e.src);
  const c1 = (panels[0] && panels[0].color) || "#C7D1D9";
  const c2 = (panels[1] && panels[1].color) || mix(c1, S.L.paper || "#EFEBE4", 0.55);
  change(() => {
    S.L.elements = S.L.elements.filter((e) => !isBg(e));
    const made = T.blocks.map((b) => {
      const [x0, y0, x1, y1] = b.r;
      const e = { type: b.t, x: Math.round((x0 + x1) / 2 * W), y: Math.round((y0 + y1) / 2 * H),
                  w: Math.round((x1 - x0) * W), h: Math.round((y1 - y0) * H), angle: 0, locked: true };
      if (b.t === "ghost") e.alpha = b.alpha;
      else { e.color = b.c === 2 ? c2 : c1; if (b.edge) { e.edge = b.edge; e.seed = Math.floor(Math.random() * 99); } }
      return e;
    });
    made.forEach((e) => { e.id = uniqueId(e.type); S.L.elements.splice(made.indexOf(e), 0, e); });
    S.sel = null;
  });
  toast("已套用模板「" + T.name + "」· Ctrl+Z 可撤销");
}
function setColor(target, col) {
  if (!/^#[0-9a-fA-F]{6}$/.test(col)) return;
  change(() => {
    if (target === "paper") S.L.paper = col.toUpperCase();
    else { const e = byId(target); if (e) e.color = col.toUpperCase(); }
  });
}
function applyPalette(P) {
  change(() => {
    S.L.paper = P.c[0];
    S.L.elements.filter((e) => e.type === "panel" && !e.src).forEach((e, i) => { e.color = P.c[1 + (i % 2)]; });
    if (P.kind) S.L.paper_style = Object.assign({}, S.L.paper_style, { kind: P.kind });
  });
}
function setCanvas(W2, H2) {
  const [W, H] = S.L.canvas;
  if (W === W2 && H === H2) return;
  const fx = W2 / W, fy = H2 / H;
  change(() => {
    S.L.elements.forEach((e) => {
      e.x = Math.round(e.x * fx); e.y = Math.round(e.y * fy);
      if (isBg(e)) { e.w = Math.round(e.w * fx); e.h = Math.round(e.h * fy); }
    });
    (S.L.notes || []).forEach((n) => { n.x = Math.round(n.x * fx); n.y = Math.round(n.y * fy); });
    S.L.canvas = [W2, H2];
  });
  fit();
}
function templateThumb(T) {
  const panels = S.L.elements.filter((e) => e.type === "panel" && !e.src);
  const c1 = (panels[0] && panels[0].color) || "#C7D1D9";
  const c2 = (panels[1] && panels[1].color) || mix(c1, S.L.paper || "#EFEBE4", 0.55);
  const [W, H] = S.L.canvas;
  return `<div class="tthumb" style="aspect-ratio:${W}/${H};background:${S.L.paper}">` + T.blocks.map((b) => {
    const [x0, y0, x1, y1] = b.r;
    const bg = b.t === "ghost" ? `rgba(255,255,255,${b.alpha / 255})` : (b.c === 2 ? c2 : c1);
    return `<i style="left:${x0 * 100}%;top:${y0 * 100}%;width:${(x1 - x0) * 100}%;height:${(y1 - y0) * 100}%;background:${bg}${b.edge ? ";border-radius:2px" : ""}"></i>`;
  }).join("") + "</div>";
}
function loadPalette() {
  S.pal = "loading";
  api("POST", "/api/palette", clean(S.L))
    .then((p) => { S.pal = p; if (S.tab === "bg") drawSide(); })
    .catch((e) => { S.pal = null; toast("取色失败：" + e.message, true); });
}
function drawBg() {
  const box = $("#panel");
  const [W, H] = S.L.canvas, ps = S.L.paper_style || {};
  if (!S.colorTarget || (S.colorTarget !== "paper" && !byId(S.colorTarget))) S.colorTarget = "paper";
  if (!S.pal) loadPalette();
  const targets = [["paper", "纸张", S.L.paper]].concat(bgBlocks().filter((e) => !e.src).map((e) => [e.id, blockName(e), e.color || "#FFFFFF"]));
  const sw = (cols) => cols.map((c) => `<button class="sw" data-c="${c}" style="background:${c}" title="${c}"></button>`).join("");
  let h = `<div class="hint" style="margin-bottom:10px">打开这个标签时，前景的图会变淡、点不到，你可以直接在画布上拖动、拉伸背景色块。</div>
    <div class="sec"><div class="sec-t">模板</div><div class="tgrid">${TEMPLATES.map((T, i) => `<button class="tpl" data-t="${i}">${templateThumb(T)}<span>${T.name}</span></button>`).join("")}</div></div>
    <div class="sec"><div class="sec-t">颜色</div>
      <div class="targets">${targets.map(([id, nm, col]) => `<div class="target${S.colorTarget === id ? " on" : ""}" data-id="${esc(id)}">
        <span class="dot" style="background:${col}"></span><span class="tn">${esc(nm)}</span>
        <input type="text" class="hex" value="${esc(col)}" spellcheck="false"><input type="color" class="pick" value="${esc((col || "#ffffff").toLowerCase())}" title="自定义颜色"></div>`).join("")}</div>
      <div class="hint" style="margin:6px 0 4px">先点上面一行选中要改的，再点下面的色卡；也可以直接输入色号或用取色器。</div>
      <div class="swlabel">从画面里的图取色 <button class="ghostbtn mini" id="rePal">重新取色</button></div>
      ${S.pal && S.pal.colors ? `<div class="swrow">${sw(S.pal.colors)}</div><div class="swrow">${sw(S.pal.soft)}</div>` : '<div class="hint">取色中…</div>'}
      <div class="swlabel">配色方案（纸 / 色块 / 第二色块）</div>
      <div class="pals">${PALETTES.map((P, i) => `<button class="pal" data-p="${i}" title="${P.name}">${P.c.map((c) => `<i style="background:${c}"></i>`).join("")}<span>${P.name}</span></button>`).join("")}</div>
    </div>
    <div class="sec"><div class="sec-t">纸张</div>
      <div class="seg full" id="kindSeg" style="margin-bottom:10px">${PAPER_KINDS.map(([k, nm]) => `<button data-kind="${k}" class="${(ps.kind || "plain") === k ? "on" : ""}">${nm}</button>`).join("")}</div>
      <div id="paperFields">${slider("grain", "纹理强度", 0, 2, 0.05, ps.grain ?? 1)}${slider("vignette", "四角压暗", 0, 0.3, 0.01, ps.vignette ?? 0.07)}</div>
      <div class="fl" style="margin-top:4px"><span>画布比例</span><span class="hint">${W} × ${H}</span></div>
      <div class="seg full" id="ratioSeg">${RATIOS.map(([nm, w, hh]) => `<button data-w="${w}" data-h="${hh}" class="${W === w && H === hh ? "on" : ""}">${nm}</button>`).join("")}</div>
      <div class="hint" style="margin-top:4px">改比例时所有图按比例挪位置，色块跟着拉伸，图本身大小不变。</div>
    </div>
    <div class="sec"><div class="sec-t">色块（${bgBlocks().length}）</div><div id="blocks"></div>
      <div class="btnrow" style="margin-top:8px"><button id="addPanel">＋ 色块</button><button id="addGhost">＋ 白色叠影</button></div></div>`;
  box.innerHTML = h;

  box.querySelectorAll(".tpl").forEach((b) => { b.onclick = () => applyTemplate(TEMPLATES[+b.dataset.t]); });
  box.querySelectorAll(".target").forEach((d) => {
    const id = d.dataset.id;
    d.addEventListener("click", (ev) => { if (ev.target.tagName === "INPUT") return; S.colorTarget = id; drawBg(); });
    d.querySelector(".hex").addEventListener("focus", () => { if (S.colorTarget !== id) { S.colorTarget = id; box.querySelectorAll(".target").forEach((x) => x.classList.toggle("on", x === d)); } });
    d.querySelector(".hex").addEventListener("change", (ev) => setColor(id, ev.target.value.trim().replace(/^([0-9a-f]{6})$/i, "#$1")));
    d.querySelector(".pick").addEventListener("change", (ev) => { S.colorTarget = id; setColor(id, ev.target.value); });
  });
  box.querySelectorAll(".sw").forEach((b) => { b.onclick = () => setColor(S.colorTarget, b.dataset.c); });
  box.querySelectorAll(".pal").forEach((b) => { b.onclick = () => applyPalette(PALETTES[+b.dataset.p]); });
  $("#rePal").onclick = loadPalette;
  box.querySelectorAll("#kindSeg button").forEach((b) => { b.onclick = () => change(() => { S.L.paper_style = Object.assign({}, S.L.paper_style, { kind: b.dataset.kind }); }); });
  box.querySelectorAll("#ratioSeg button").forEach((b) => { b.onclick = () => setCanvas(+b.dataset.w, +b.dataset.h); });
  bindFields($("#paperFields"), null, (k, v) => { S.L.paper_style = Object.assign({}, S.L.paper_style, { [k]: v }); });
  $("#addPanel").onclick = () => change(() => {
    const n = { id: uniqueId("panel"), type: "panel", x: Math.round(W / 2), y: Math.round(H / 2), w: Math.round(W * 0.5), h: Math.round(H * 0.35),
                angle: 0, color: mix(S.L.paper || "#EFEBE4", "#8A8070", 0.35), locked: true };
    const last = S.L.elements.reduce((m, e, i) => (isBg(e) ? i : m), -1);
    S.L.elements.splice(last + 1, 0, n); S.sel = n.id; S.colorTarget = n.id;
  });
  $("#addGhost").onclick = () => change(() => {
    const n = { id: uniqueId("ghost"), type: "ghost", x: Math.round(W / 2), y: Math.round(H / 2), w: Math.round(W * 0.8), h: Math.round(H * 0.7), angle: 0, alpha: 80, locked: true };
    S.L.elements.splice(0, 0, n); S.sel = n.id;
  });

  const blocks = $("#blocks");
  [...bgBlocks()].reverse().forEach((e) => {
    const d = document.createElement("div");
    d.className = "block" + (S.sel === e.id ? " sel" : "");
    let bh = `<div class="bh"><span class="dot" style="${e.type === "ghost" ? "background:repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/8px 8px" : `background:${e.src ? "#999" : e.color}`}"></span>
      <b>${esc(blockName(e))}</b><span class="sp"></span>
      <button class="ib" data-a="center" title="水平居中">↔</button>
      <button class="ib" data-a="hide" title="${e.hidden ? "显示" : "隐藏"}">${e.hidden ? ICON.eyeOff : ICON.eye}</button>
      <button class="ib danger" data-a="del" title="删除">×</button></div><div class="bf">`;
    bh += slider("w", "宽", 40, Math.round(W * 1.1), 1, e.w, "px") + slider("h", "高", 40, Math.round(H * 1.1), 1, e.h, "px");
    bh += `<div class="row2 field"><label>X <input type="number" data-k="x" value="${e.x}"></label><label>Y <input type="number" data-k="y" value="${e.y}"></label></div>`;
    if (e.type === "ghost") bh += slider("alpha", "不透明度", 0, 255, 1, e.alpha ?? 80);
    else if (!e.src) {
      bh += slider("depth", "纸纹", 0, 2, 0.05, e.depth ?? 1);
      bh += slider("angle", "倾斜", -8, 8, 0.5, e.angle || 0, "°");
      bh += `<div class="seg full edgeSeg"><button data-edge="clean" class="${e.edge !== "torn" ? "on" : ""}">平整裁边</button><button data-edge="torn" class="${e.edge === "torn" ? "on" : ""}">手撕毛边</button></div>`;
    } else bh += slider("fade", "褪色", 0, 1, 0.02, e.fade ?? 0);
    d.innerHTML = bh + "</div>";
    d.querySelector(".bh").addEventListener("click", (ev) => {
      const a = ev.target.closest("[data-a]");
      if (a && a.dataset.a === "del") return removeEl(e.id);
      if (a && a.dataset.a === "hide") return change(() => { e.hidden = !e.hidden; });
      if (a && a.dataset.a === "center") return change(() => { e.x = Math.round(W / 2); });
      S.sel = e.id; if (!e.src && e.type === "panel") S.colorTarget = e.id; refresh();
    });
    d.querySelectorAll(".edgeSeg button").forEach((b) => { b.onclick = () => change(() => { e.edge = b.dataset.edge; if (e.edge === "torn" && e.seed === undefined) e.seed = 0; }); });
    bindFields(d.querySelector(".bf"), e, (k, v) => { e[k] = v; });
    blocks.appendChild(d);
  });
}
function drawAssets() {
  const box = $("#panel");
  const folders = [...new Set(S.assets.map((a) => a.folder))];
  const e0 = S.sel && byId(S.sel);
  let h = "";
  if (S.replacing && e0) h += `<div class="banner"><span>点一张图，替换「${esc(label(e0))}」</span><button class="ghostbtn" id="cancelRep">取消</button></div>`;
  h += `<label class="upl" id="upl"><input type="file" id="uplIn" accept="image/*" multiple hidden><b>＋ 上传照片 / 素材</b><small>点这里选文件，或把文件拖进来；也可以直接拖到画布上</small></label>`;
  if (!(S.replacing && e0)) h += `<div class="hint" style="margin-bottom:8px">点一下加到画面中间，或直接拖到画布上的位置。透明底的 PNG 会当作抠图。</div>`;
  h += `<div class="folders">${folders.map((f) => `<button data-f="${esc(f)}" class="${f === S.folder ? "on" : ""}">${FOLDER[f] || esc(f)}</button>`).join("")}</div>`;
  const fresh = (a) => (S.fresh && S.fresh.has(a.path) ? 0 : 1);          // just-uploaded first
  h += `<div class="grid">${S.assets.filter((a) => a.folder === S.folder).sort((a, b) => fresh(a) - fresh(b)).map((a) =>
    `<div class="a${S.fresh && S.fresh.has(a.path) ? " new" : ""}" draggable="true" data-p="${esc(a.path)}" title="${esc(a.path.split("/").pop())}${a.alpha ? "（透明底）" : ""}"><img src="${esc(a.thumb)}" loading="lazy" draggable="false">${a.alpha ? '<span class="tag">抠图</span>' : ""}</div>`).join("")}</div>`;
  if (!S.assets.length) h += '<div class="hint">素材加载中…</div>';
  box.innerHTML = h;
  const c = $("#cancelRep");
  if (c) c.onclick = () => setReplacing(false);
  const upl = $("#upl"), inp = $("#uplIn");
  inp.onchange = () => { if (inp.files.length) uploadFiles(inp.files); inp.value = ""; };
  upl.addEventListener("dragover", (ev) => { if (hasFiles(ev)) { ev.preventDefault(); upl.classList.add("over"); } });
  upl.addEventListener("dragleave", () => upl.classList.remove("over"));
  upl.addEventListener("drop", (ev) => { upl.classList.remove("over"); if (hasFiles(ev)) { ev.preventDefault(); ev.stopPropagation(); uploadFiles(ev.dataTransfer.files); } });
  box.querySelectorAll("[data-f]").forEach((b) => { b.onclick = () => { S.folder = b.dataset.f; drawAssets(); }; });
  box.querySelectorAll(".a").forEach((d) => {
    const a = S.assets.find((q) => q.path === d.dataset.p);
    d.onclick = () => addAsset(a);
    d.addEventListener("dragstart", (ev) => { ev.dataTransfer.setData("text/x-asset", a.path); ev.dataTransfer.effectAllowed = "copy"; });
  });
}
function drawLayers() {
  const box = $("#panel");
  box.innerHTML = `<div class="hint" style="margin-bottom:8px">上面的盖住下面的。拖动排序；锁定后在画布上点不到它。</div><div id="layerList"></div>`;
  const list = $("#layerList");
  let dragId = null;
  [...S.L.elements].reverse().forEach((e) => {
    const d = document.createElement("div");
    d.className = "layer" + (S.sel === e.id ? " sel" : "") + (e.hidden ? " hid" : "");
    d.draggable = true;
    d.innerHTML = `<div class="th" style="${thumbStyle(e)}"></div><div class="meta"><div class="nm">${esc(label(e))}</div><span class="chip">${TYPE[e.type]}</span></div>
      <button class="ib${e.hidden ? "" : " on"}" data-a="hide" title="${e.hidden ? "显示" : "隐藏"}">${e.hidden ? ICON.eyeOff : ICON.eye}</button>
      <button class="ib${e.locked ? " on" : ""}" data-a="lock" title="${e.locked ? "解锁" : "锁定"}">${e.locked ? ICON.lock : ICON.unlock}</button>`;
    d.addEventListener("click", (ev) => {
      const a = ev.target.closest("[data-a]");
      if (a && a.dataset.a === "hide") return change(() => { e.hidden = !e.hidden; });
      if (a && a.dataset.a === "lock") return change(() => { e.locked = !e.locked; });
      select(e.id);
    });
    d.addEventListener("dragstart", (ev) => { dragId = e.id; ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", e.id); });
    d.addEventListener("dragover", (ev) => {
      if (!dragId || dragId === e.id) return;
      ev.preventDefault();
      const r = d.getBoundingClientRect(), before = ev.clientY < r.top + r.height / 2;
      list.querySelectorAll(".layer").forEach((x) => x.classList.remove("drop-before", "drop-after"));
      d.classList.add(before ? "drop-before" : "drop-after");
    });
    d.addEventListener("dragleave", () => d.classList.remove("drop-before", "drop-after"));
    d.addEventListener("drop", (ev) => {
      ev.preventDefault();
      if (!dragId || dragId === e.id) return;
      const above = d.classList.contains("drop-before");   // list is top->bottom, so "before" = above
      const id = dragId; dragId = null;
      change(() => {
        const a = S.L.elements, i = a.findIndex((q) => q.id === id);
        const [m] = a.splice(i, 1);
        const j = a.findIndex((q) => q.id === e.id);
        a.splice(above ? j + 1 : j, 0, m);
      });
    });
    d.addEventListener("dragend", () => { dragId = null; list.querySelectorAll(".layer").forEach((x) => x.classList.remove("drop-before", "drop-after")); });
    list.appendChild(d);
  });
}
function drawNotes() {
  const box = $("#panel");
  const notes = S.L.notes || [];
  const open = notes.filter((n) => !n.done).length;
  let h = `<div class="btnrow" style="margin-bottom:10px"><button id="addNote" class="${S.mode === "note" ? "on primary" : ""}">✎ 在画布上加备注</button></div>`;
  if (!notes.length) {
    h += `<div class="hint">还没有备注。<br><br>按 N（或点上面按钮），再点画布上的任意位置，写下想法，比如「这张再小一点」「这里太空了」。<br><br>写完跟 Claude 说一声「看备注」，Claude 会读到每条备注和它钉在哪张图上，然后直接改；画布会自动刷新。</div>`;
  } else {
    h += `<div class="hint" style="margin-bottom:8px">${open} 条未处理 · 共 ${notes.length} 条</div>`;
    h += notes.map((n, i) => `<div class="note${n.done ? " done" : ""}${S.activeNote === n.id ? " active" : ""}" data-n="${esc(n.id)}">
      <div class="nh"><span class="num">${i + 1}</span><span>${esc(label(byId(n.target)))}</span>${n.done ? "<span>· 已处理</span>" : ""}</div>
      <div class="tx">${esc(n.text || "(空)")}</div>${n.reply ? `<div class="reply"><b>Claude</b>${esc(n.reply)}</div>` : ""}</div>`).join("");
  }
  box.innerHTML = h;
  $("#addNote").onclick = () => setMode(S.mode === "note" ? "move" : "note");
  box.querySelectorAll(".note").forEach((d) => d.addEventListener("click", () => {
    const n = notes.find((q) => q.id === d.dataset.n);
    if (n.target && byId(n.target)) { S.sel = n.target; refresh(false); }
    openNote(n.id);
  }));
}

// ------------------------------------------------------------------ top bar
$("#btnCover").onclick = () => { S.showCover = !S.showCover; $("#btnCover").classList.toggle("on", S.showCover); refresh(false); };
$("#btnUndo").onclick = doUndo;
$("#btnRedo").onclick = doRedo;
$("#btnRender").onclick = async () => {
  const b = $("#btnRender");
  if (b.classList.contains("busy")) return;
  b.classList.add("busy");
  b.innerHTML = '<span class="spin"></span>渲染中…';
  try {
    await save();
    const r = await api("POST", "/api/render/" + S.name);
    const t = Date.now();
    $("#mBody").innerHTML = r.paths.map((p) => `<figure><img src="${esc(p)}?t=${t}"><figcaption>${esc(p.slice(1))}</figcaption></figure>`).join("");
    $("#mTitle").textContent = `成品 · ${S.name} · ${r.seconds}s`;
    $("#modal").hidden = false;
  } catch (e) { toast("渲染失败：" + e.message, true); }
  b.classList.remove("busy");
  b.textContent = "渲染成品";
};
$("#mClose").onclick = () => { $("#modal").hidden = true; };
$("#modal").addEventListener("click", (ev) => { if (ev.target.id === "modal") $("#modal").hidden = true; });
$("#btnSaveAs").onclick = async () => {
  const nm = prompt("另存为（英文、数字、下划线）：", S.name + "_v2");
  if (!nm) return;
  const safe = nm.replace(/[^\w-]/g, "");
  if (!safe) return;
  syncNotePositions();
  await api("PUT", "/api/layout/" + safe, clean(S.L));
  await loadList(safe);
  await load(safe);
  history.replaceState(null, "", "?layout=" + S.name);
  toast("已另存为 " + safe);
};
$("#layoutSel").onchange = async () => { await save(); await load($("#layoutSel").value); history.replaceState(null, "", "?layout=" + S.name); };

async function loadList(selected) {
  const names = await api("GET", "/api/layouts");
  $("#layoutSel").innerHTML = names.map((n) => `<option${n === selected ? " selected" : ""}>${esc(n)}</option>`).join("");
  return names;
}
async function load(name, keepView) {
  const L = await api("GET", "/api/layout/" + name);
  S.lastMtime = L._mtime;
  delete L._mtime;
  L.notes = L.notes || [];
  const first = S.name !== name;
  if (first && S.L) closeNote();
  S.L = L;
  S.name = name;
  S.dirty = false;
  saveState("saved");
  if (first) { S.pal = null; S.colorTarget = "paper"; }
  if (first) { S.undo = []; S.redo = []; S.sel = null; S.replacing = false; NODES.forEach((d) => d.remove()); NODES.clear(); updUndo(); }
  if (S.sel && !byId(S.sel)) S.sel = null;
  if (S.activeNote && !L.notes.some((n) => n.id === S.activeNote)) { S.activeNote = null; $("#notepop").hidden = true; }
  $("#layoutSel").value = name;
  if (first && !keepView) fit();
  refresh();
}
window.addEventListener("beforeunload", () => { if (S.dirty) save(); });
(async function init() {
  setMode("move");
  setTab("props");
  updUndo();
  try {
    const names = await loadList();
    const want = new URLSearchParams(location.search).get("layout");
    await load(names.includes(want) ? want : names[0]);
    S.assets = await api("GET", "/api/assets");
    if (S.tab === "assets") drawSide();
  } catch (e) { toast("连接服务器失败：" + e.message, true); }
})();
window.studio = S;                                 // for debugging from the console
