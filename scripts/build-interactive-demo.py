#!/usr/bin/env python3
"""
Genera un MP4 "demo" que recorre TODO el árbol de una serie interactiva de Dedalo,
intercalando cartones de decisión entre los clips (muestra las interacciones en vídeo).

Lee el grafo de `.data/db.json` (repo JsonRepo), usa los clips `node.clip_video_url`
locales de `public/`, pinta los cartones con Pillow y los compone con ffmpeg (concat).

Uso:
    python3 scripts/build-interactive-demo.py <seriesId> [--out RUTA.mp4]

Requisitos:
    - ffmpeg / ffprobe en el PATH.
    - Pillow (en un venv):  python3 -m venv .venv && .venv/bin/pip install Pillow
      y ejecuta el script con ese intérprete:  .venv/bin/python scripts/build-interactive-demo.py ...

Nota: solo compone clips LOCALES (rutas bajo /public, p. ej. /generated/..). Si un nodo
no tiene clip local, se muestra solo su cartón de título. Ver README en scripts/.
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit("Falta Pillow. Crea un venv:\n  python3 -m venv .venv && .venv/bin/pip install Pillow\n"
             "y ejecútalo con  .venv/bin/python scripts/build-interactive-demo.py ...")

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PUBLIC = os.path.join(REPO, "public")

BG = (11, 11, 15); VIOLET = (167, 139, 250); MUTED = (154, 154, 171)
WHITE = (243, 243, 247); INK = (11, 11, 15)

FONT_CANDIDATES_BOLD = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_CANDIDATES_REG = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]

def pick(cands):
    for c in cands:
        if os.path.exists(c):
            return c
    return None

FB = pick(FONT_CANDIDATES_BOLD); FR = pick(FONT_CANDIDATES_REG)
if not FB or not FR:
    sys.exit("No encuentro fuentes TTF (Arial/DejaVu). Ajusta FONT_CANDIDATES_* en el script.")


# ---------- Render de cartones ----------
class CardMaker:
    def __init__(self, w, h):
        self.w, self.h = w, h

    def font(self, bold, size):
        return ImageFont.truetype(FB if bold else FR, size)

    def _center(self, d, y, text, f, fill):
        bb = d.textbbox((0, 0), text, font=f)
        d.text(((self.w - (bb[2] - bb[0])) / 2 - bb[0], y), text, font=f, fill=fill)

    def _chip(self, d, y, text, f):
        bb = d.textbbox((0, 0), text, font=f)
        tw, th = bb[2] - bb[0], bb[3] - bb[1]
        padx, pady = 22, 14
        bw, bh = tw + padx * 2, th + pady * 2
        x0 = (self.w - bw) / 2
        d.rounded_rectangle([x0, y, x0 + bw, y + bh], radius=14, fill=VIOLET)
        d.text(((self.w - tw) / 2 - bb[0], y + pady - bb[1]), text, font=f, fill=INK)

    def _wrap(self, d, text, f, max_w):
        words, lines, cur = text.split(), [], ""
        for w in words:
            t = (cur + " " + w).strip()
            if d.textlength(t, font=f) <= max_w:
                cur = t
            else:
                if cur:
                    lines.append(cur)
                cur = w
        if cur:
            lines.append(cur)
        return lines

    def base(self):
        img = Image.new("RGB", (self.w, self.h), BG)
        return img, ImageDraw.Draw(img)

    def intro(self, title, logline):
        img, d = self.base()
        cy = self.h // 2 - 90
        self._center(d, cy, "DEDALO", self.font(True, 22), VIOLET)
        self._center(d, cy + 34, title, self.font(True, 50), WHITE)
        self._center(d, cy + 115, "microdrama interactivo", self.font(False, 24), MUTED)
        if logline:
            f = self.font(False, 20)
            lines = self._wrap(d, logline, f, self.w - 70)[:3]
            for i, ln in enumerate(lines):
                self._center(d, cy + 165 + i * 28, ln, f, MUTED)
        return img

    def decision(self, node_title, options, chosen_idx):
        img, d = self.base()
        self._center(d, 120, node_title or "Decisión", self.font(True, 30), WHITE)
        self._center(d, 172, "¿Qué camino eliges?", self.font(False, 24), MUTED)
        y = 290
        for i, label in enumerate(options):
            text = f"{i + 1}   {label}"
            if i == chosen_idx:
                self._chip(d, y, text, self.font(True, 24))
                y += 90
            else:
                self._center(d, y + 6, text, self.font(False, 23), MUTED)
                y += 72
        self._center(d, self.h - 150, f"eliges: {options[chosen_idx]}", self.font(True, 22), VIOLET)
        return img

    def flow(self, summary, label):
        img, d = self.base()
        if summary:
            self._center(d, self.h // 2 - 40, summary, self.font(False, 24), MUTED)
        self._center(d, self.h // 2, label, self.font(True, 30), WHITE)
        return img

    def ending(self, label):
        img, d = self.base()
        self._center(d, self.h // 2 - 40, "FINAL", self.font(True, 24), VIOLET)
        self._center(d, self.h // 2, label, self.font(True, 34), WHITE)
        return img

    def end(self):
        img, d = self.base()
        self._center(d, self.h // 2 - 30, "Tú eliges el camino", self.font(False, 26), MUTED)
        self._center(d, self.h // 2 + 10, "Creado con DEDALO", self.font(True, 30), VIOLET)
        return img


# ---------- Grafo ----------
def load_graph(series_id):
    with open(os.path.join(REPO, ".data", "db.json"), encoding="utf8") as f:
        db = json.load(f)
    series = next((s for s in db.get("series", []) if s["id"] == series_id), None)
    if not series:
        ids = ", ".join(s["id"] for s in db.get("series", []))
        sys.exit(f"Serie '{series_id}' no encontrada. Disponibles: {ids}")
    nodes = {n["id"]: n for n in db.get("nodes", []) if n["series_id"] == series_id}
    choices = [c for c in db.get("choices", []) if c["from_node_id"] in nodes]
    out = {nid: [] for nid in nodes}
    for c in sorted(choices, key=lambda c: c.get("order_index", 0)):
        if c["to_node_id"] in nodes:
            out[c["from_node_id"]].append(c)
    start = next((n["id"] for n in nodes.values() if n.get("is_start")), None) or next(iter(nodes), None)
    return series, nodes, out, start


def clip_path(node):
    url = node.get("clip_video_url") or ""
    if url.startswith("/"):
        p = os.path.join(PUBLIC, url.lstrip("/"))
        return p if os.path.exists(p) else None
    return None


def plan(series, nodes, out, start):
    """DFS que cubre todas las ramas. Devuelve lista de ('clip'|'card', payload)."""
    seq = []
    seq.append(("card", ("intro", series.get("title", "Serie"), series.get("logline") or "")))

    def visit(nid, path):
        node = nodes[nid]
        cp = clip_path(node)
        if cp:
            seq.append(("clip", cp))
        if node.get("is_ending"):
            seq.append(("card", ("ending", node.get("ending_label") or node.get("title") or "Fin")))
            return
        edges = out.get(nid, [])
        if len(edges) == 0:
            return
        if len(edges) == 1:
            c = edges[0]
            seq.append(("card", ("flow", node.get("summary") or "", c.get("label") or "Continuar")))
            if c["to_node_id"] not in path:
                visit(c["to_node_id"], path | {nid})
        else:
            labels = [c.get("label") or f"Opción {i+1}" for i, c in enumerate(edges)]
            for i, c in enumerate(edges):
                seq.append(("card", ("decision", node.get("title") or node.get("code"), labels, i)))
                if c["to_node_id"] not in path:
                    visit(c["to_node_id"], path | {nid})

    visit(start, set())
    seq.append(("card", ("end",)))
    return seq


# ---------- Composición ffmpeg ----------
def probe_dims(path):
    try:
        out = subprocess.check_output(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", path],
            text=True).strip()
        w, h = out.split("x")[:2]
        return int(w), int(h)
    except Exception:
        return None


CARD_DUR = {"intro": 3.0, "decision": 4.0, "flow": 2.5, "ending": 2.5, "end": 4.0}
FPS = 24


def run(cmd):
    subprocess.run(cmd, check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("series_id")
    ap.add_argument("--out", default=None)
    args = ap.parse_args()

    series, nodes, out, start = load_graph(args.series_id)
    seq = plan(series, nodes, out, start)

    # Dimensiones: del primer clip disponible, si no 448x672 (9:16).
    dims = None
    for kind, payload in seq:
        if kind == "clip":
            dims = probe_dims(payload)
            if dims:
                break
    W, H = dims or (448, 672)
    cm = CardMaker(W, H)

    out_path = args.out or os.path.join(PUBLIC, "share", args.series_id, f"{args.series_id}-demo-interactivo.mp4")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)

    work = tempfile.mkdtemp(prefix="dedalo-demo-")
    venc = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", str(FPS), "-profile:v", "high", "-preset", "veryfast"]
    aenc = ["-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "128k"]
    segments = []

    for idx, (kind, payload) in enumerate(seq):
        seg = os.path.join(work, f"{idx:03d}.mp4")
        if kind == "clip":
            run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", payload,
                 "-vf", f"scale={W}:{H},setsar=1", *venc, *aenc, seg])
        else:
            ctype = payload[0]
            dur = CARD_DUR[ctype]
            if ctype == "intro":
                img = cm.intro(payload[1], payload[2])
            elif ctype == "decision":
                img = cm.decision(payload[1], payload[2], payload[3])
            elif ctype == "flow":
                img = cm.flow(payload[1], payload[2])
            elif ctype == "ending":
                img = cm.ending(payload[1])
            else:
                img = cm.end()
            png = os.path.join(work, f"{idx:03d}.png")
            img.save(png)
            run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                 "-loop", "1", "-framerate", str(FPS), "-t", str(dur), "-i", png,
                 "-f", "lavfi", "-t", str(dur), "-i", "anullsrc=r=48000:cl=stereo",
                 "-vf", f"scale={W}:{H},setsar=1", *venc, *aenc, "-shortest", seg])
        segments.append(seg)
        print(f"  [{idx+1}/{len(seq)}] {kind}")

    listf = os.path.join(work, "list.txt")
    with open(listf, "w") as f:
        for s in segments:
            f.write(f"file '{s}'\n")
    run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0",
         "-i", listf, "-c", "copy", out_path])

    print(f"\nLISTO → {out_path}  ({W}x{H})")


if __name__ == "__main__":
    main()
