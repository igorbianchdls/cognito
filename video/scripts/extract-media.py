#!/usr/bin/env python3
"""Recorta mídia real (cards UGC, rostos, imagem do tweet) de quadros do vídeo original.

Uso: python3 scripts/extract-media.py /caminho/ParkerVideoLaunch.mp4
Gera public/media/{ugc00..ugc10,face00..face11,tweet}.jpg (fora do git).
Requer ffmpeg, numpy e opencv-python.
"""
import os, subprocess, sys, tempfile
import cv2
import numpy as np

SRC = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "..", "public", "media")
os.makedirs(OUT, exist_ok=True)
TMP = tempfile.mkdtemp()


def frame(t):
    p = os.path.join(TMP, f"f{t}.png")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", str(t), "-i", SRC, "-vframes", "1", p], check=True)
    return cv2.imread(p)


def near(img, cols, d):
    m = np.zeros(img.shape[:2], bool)
    for c in cols:
        m |= np.abs(img.astype(int) - np.array(c[::-1])).sum(2) < d
    return m


def boxes(img, bg, minw, aspect, tol, open_k=5, edge=False):
    fg = cv2.morphologyEx((~bg).astype(np.uint8), cv2.MORPH_OPEN, np.ones((open_k, open_k), np.uint8))
    _, _, st, _ = cv2.connectedComponentsWithStats(fg)
    H, W = img.shape[:2]
    res = []
    for x, y, w, h, a in st[1:]:
        if w < minw or abs(h / w - aspect) > tol or a < 0.8 * w * h:
            continue
        if edge and (x < 3 or y < 3 or x + w > W - 3 or y + h > H - 3):
            continue
        res.append((x, y, w, h))
    return res


def save(name, img, size):
    cv2.imwrite(os.path.join(OUT, name), cv2.resize(img, size, interpolation=cv2.INTER_CUBIC), [cv2.IMWRITE_JPEG_QUALITY, 88])


# Cards UGC (9:16): grade amarela em 81.0 s e recomendações do TikTok em 60.5 s
ugc = []
for t, cols in [(81.0, [(240, 208, 37), (232, 196, 24), (236, 200, 30)]), (60.5, [(255, 255, 255), (248, 248, 250), (244, 245, 247)])]:
    img = frame(t)
    for x, y, w, h in boxes(img, near(img, cols, 60), 120, 1.78, 0.25):
        ugc.append(img[y + int(h * 0.03): y + h - int(h * 0.03), x + int(w * 0.04): x + w - int(w * 0.04)])
img = frame(25.8)  # card do celular ("Going to see a West End show")
x, y, w, h = max(boxes(img, near(img, [(237, 241, 243)], 40), 150, 1.75, 0.4, 7), key=lambda b: b[2] * b[3])
ugc.append(img[y + int(h * 0.03): y + h - int(h * 0.03), x + int(w * 0.05): x + w - int(w * 0.05)])
for i, c in enumerate(ugc):
    save(f"ugc{i:02d}.jpg", c, (360, 640))

# Rostos: tiles sobre o xadrez roxo (87.8–90.3 s), sem duplicatas, os mais nítidos
cands = []
for t in [87.8, 88.2, 88.5, 89.0, 89.6, 90.3]:
    img = frame(t)
    bg = near(img, [(126, 113, 192), (119, 106, 183), (122, 110, 188), (130, 118, 196), (115, 103, 180)], 50)
    for x, y, w, h in boxes(img, bg, 80, 1.0, 0.15, edge=True):
        i = int(w * 0.07)
        c = img[y + i: y + h - i, x + i: x + w - i]
        g = cv2.resize(cv2.cvtColor(c, cv2.COLOR_BGR2GRAY), (128, 128))
        cands.append((cv2.Laplacian(g, cv2.CV_64F).var(), c))
cands.sort(key=lambda z: -z[0])
kept = []
for sharp, c in cands:
    if sharp < 60:
        continue
    sig = cv2.resize(cv2.cvtColor(c, cv2.COLOR_BGR2GRAY), (12, 12)).astype(float)
    if any(np.abs(sig - s).mean() < 14 for s, _ in kept):
        continue
    kept.append((sig, c))
# a 5ª e a 10ª são a mesma pessoa de outros tiles (em outro tamanho); o recorte interno tira os cantos roxos
faces = []
for k, (_, c) in enumerate(kept[:10]):
    if k in (4, 9):
        continue
    c = cv2.resize(c, (256, 256), interpolation=cv2.INTER_CUBIC)[28:228, 28:228]
    faces.append((None, c))
# retratos grandes da planilha (93.5 s)
img = frame(93.5)
faces += [(None, img[y: y + s, x: x + s]) for x, y, s in [(845, 50, 290), (1445, 112, 272), (850, 420, 400), (490, 580, 270)]]
for i, (_, c) in enumerate(faces[:12]):
    save(f"face{i:02d}.jpg", c, (256, 256))

# Imagem do tweet (parte visível no topo do quadro em 97.5 s)
cv2.imwrite(os.path.join(OUT, "tweet.jpg"), frame(97.5)[0:272, 146:1746], [cv2.IMWRITE_JPEG_QUALITY, 88])
print(f"{len(ugc)} UGC, {min(12, len(faces))} rostos em {os.path.abspath(OUT)}")


# Clipes curtos (os cards do original são vídeos tocando): recorta cada card quadro a
# quadro, acompanhando a posição dele, e salva como sequência de JPGs em media/clips.
def clips(t0, t1, cols, ref_names, minw=120, aspect=1.78, tol=0.25):
    d = os.path.join(TMP, f"clip{t0}")
    os.makedirs(d, exist_ok=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", str(t0), "-t", str(t1 - t0), "-i", SRC, os.path.join(d, "%04d.png")], check=True)
    frames = sorted(os.listdir(d))
    first = cv2.imread(os.path.join(d, frames[0]))
    refs = sorted(boxes(first, near(first, cols, 60), minw, aspect, tol), key=lambda b: (b[1] // 100, b[0]))
    for k, (rx, ry, rw, rh) in enumerate(refs[: len(ref_names)]):
        out = os.path.join(OUT, "clips", ref_names[k])
        os.makedirs(out, exist_ok=True)
        last = (rx, ry, rw, rh)
        for n, fn in enumerate(frames):
            img = cv2.imread(os.path.join(d, fn))
            cand = boxes(img, near(img, cols, 60), minw, aspect, tol)
            # o card mais próximo do quadro anterior
            if cand:
                b = min(cand, key=lambda c: abs(c[0] - last[0]) + abs(c[1] - last[1]))
                if abs(b[0] - last[0]) + abs(b[1] - last[1]) < 60:
                    last = b
            x, y, w, h = last
            c = img[y + int(h * 0.03): y + h - int(h * 0.03), x + int(w * 0.04): x + w - int(w * 0.04)]
            save(os.path.join("clips", ref_names[k], f"{n:03d}.jpg"), c, (360, 640))
    return len(frames)


YELLOW = [(240, 208, 37), (232, 196, 24), (236, 200, 30)]
n = clips(80.8, 81.9, YELLOW, [f"grid{i}" for i in range(10)])
print(f"clipes da grade: {n} quadros")


# Cards da estante "with Parker" (grade final medida em 85.0 s: 9 colunas, passo 104.25 px,
# linhas a cada 175.75 px, cards de 86x150). Os 8 do canto superior direito e as linhas de baixo.
f = frame(85.0)
os.makedirs(os.path.join(OUT, "grid"), exist_ok=True)
cells = [(5 + k % 4, k // 4) for k in range(8)] + [(c, r) for r in range(2, 5) for c in range(9)]
for k, (c, r) in enumerate(cells):
    cx, cy = 542 + c * 104.25, 187 + r * 175.75
    x0, y0 = int(round(cx - 40)), int(round(cy - 72))
    save(os.path.join("grid", f"p{k:02d}.jpg"), f[y0:y0 + 144, x0:x0 + 80], (180, 324))
print(f"cards da estante: {len(cells)}")
# os 10 cards "antes" parados (81.5 s), para os que não têm clipe
f = frame(81.5)
for i in range(10):
    x, y = [198, 516, 832, 1148, 1464][i % 5], [46, 588][i // 5]
    save(os.path.join("grid", f"b{i}.jpg"), f[y + 4:y + 452, x + 4:x + 253], (360, 640))
