"""Similaridade réplica x original por cena (SSIM em cinza, 480x270, sem a faixa de legenda).
uso: python3 -I score.py orig.rgb rep.rgb [scene filter]"""
import sys, re, glob
import numpy as np, cv2
import os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

W, H = 480, 270
CAP = 236  # linhas abaixo disso têm a legenda
orig = np.memmap(sys.argv[1], np.uint8, 'r').reshape(-1, H, W, 3)
rep = np.memmap(sys.argv[2], np.uint8, 'r').reshape(-1, H, W, 3)
n = min(len(orig), len(rep))

def ssim(a, b):
    a = a.astype(np.float32); b = b.astype(np.float32)
    C1, C2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    g = lambda x: cv2.GaussianBlur(x, (11, 11), 1.5)
    ma, mb = g(a), g(b)
    va, vb, cov = g(a * a) - ma * ma, g(b * b) - mb * mb, g(a * b) - ma * mb
    m = ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2))
    return float(m.mean())

def gray(x):
    return cv2.cvtColor(np.ascontiguousarray(x[:CAP]), cv2.COLOR_RGB2GRAY)

scenes = []
for fn in glob.glob(ROOT + '/src/scenes/*.tsx'):
    for m in re.finditer(r'export const ([A-Z_]+): \[number, number\] = \[([\d.]+), ([\d.]+)\]', open(fn).read()):
        scenes.append((float(m[2]), float(m[3]), m[1]))
scenes.sort()
flt = sys.argv[3] if len(sys.argv) > 3 else None

per = np.full(n, np.nan)
col = np.full(n, np.nan)
for i in range(n):
    t = i / 30
    if not any(a <= t < b for a, b, _ in scenes):
        continue
    per[i] = ssim(gray(orig[i]), gray(rep[i]))
    # diferença média de cor (0..255) em baixa resolução: pega posição/cor grosseira
    a = cv2.resize(orig[i][:CAP], (60, 30), interpolation=cv2.INTER_AREA).astype(np.float32)
    b = cv2.resize(rep[i][:CAP], (60, 30), interpolation=cv2.INTER_AREA).astype(np.float32)
    col[i] = np.abs(a - b).mean()
np.save('per.npy', per); np.save('col.npy', col)

tot = []
for a, b, name in scenes:
    if flt and flt not in name: continue
    # cada cena é avaliada só até o início da próxima (sobreposições ficam com a de cima)
    nxt = [s for s in scenes if s[0] > a]
    b2 = min(b, nxt[0][0]) if nxt else b
    idx = np.arange(int(round(a * 30)), min(n, int(round(b2 * 30))))
    s = np.nanmean(per[idx]); c = np.nanmean(col[idx])
    worst = idx[np.argsort(per[idx])[:3]] / 30
    tot.append((s, len(idx)))
    print(f'{name:13s} {a:6.2f}-{b2:6.2f}  ssim {s:.3f}  cor {c:5.1f}  piores {", ".join(f"{w:.2f}" for w in worst)}')
w = sum(s * k for s, k in tot) / sum(k for _, k in tot)
print(f'MÉDIA ponderada ssim {w:.3f}  cor {np.nanmean(col):.1f}')
