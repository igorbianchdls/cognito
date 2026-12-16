"""Rastreia uma tela plana no original: homografia (espaço da referência -> tela) por quadro,
e monta uma "placa" limpa (mediana dos quadros levados para o espaço da referência).
uso: python3 -I track.py nome t0 t1 tref [margem_px] [escala_placa]
saída: src/track/<nome>.json e public/media/plates/<nome>.jpg"""
import sys, json, subprocess, numpy as np, cv2, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

name, t0, t1, tref = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
margin = int(sys.argv[5]) if len(sys.argv) > 5 else 0
SRC = ROOT + '/public/reference.mp4'
W, H = 1920, 1080
CAP_Y = 960  # faixa da legenda (fora da detecção)

def frames(a, b):
    n = int(round((b - a) * 30))
    p = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{a:.4f}', '-i', SRC, '-frames:v', str(n), '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-'], capture_output=True).stdout
    return np.frombuffer(p, np.uint8).reshape(-1, H, W, 3)

F = frames(t0, t1)
i0 = int(round(t0 * 30))
ref_i = int(round(tref * 30)) - i0
sift = cv2.SIFT_create(4000)
mask = np.full((H, W), 255, np.uint8); mask[CAP_Y:] = 0
def feats(img):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return sift.detectAndCompute(g, mask)
K = [feats(f) for f in F]
bf = cv2.BFMatcher()
def homog(a, b):
    """H que leva pontos do quadro a para o quadro b"""
    ka, da = K[a]; kb, db = K[b]
    if da is None or db is None or len(ka) < 8 or len(kb) < 8: return None, 0
    m = bf.knnMatch(da, db, k=2)
    good = [x[0] for x in m if len(x) == 2 and x[0].distance < 0.75 * x[1].distance]
    if len(good) < 12: return None, len(good)
    pa = np.float32([ka[g.queryIdx].pt for g in good]); pb = np.float32([kb[g.trainIdx].pt for g in good])
    Hm, inl = cv2.findHomography(pa, pb, cv2.RANSAC, 3.0)
    return Hm, int(inl.sum()) if inl is not None else 0

n = len(F)
Hs = [None] * n
Hs[ref_i] = np.eye(3)
# propaga para os lados: tenta direto com a referência; se fraco, encadeia com o vizinho
for direction in (1, -1):
    i = ref_i + direction; last = ref_i
    while 0 <= i < n:
        Hd, ninl = homog(ref_i, i)
        Hc, ninc = homog(last, i)
        if Hc is not None and (Hd is None or ninc > ninl * 1.5 + 20) and ninc >= 25:
            Hs[i] = Hc @ Hs[last]
        elif Hd is not None and ninl >= 25:
            Hs[i] = Hd
        else:
            Hs[i] = None
        print(f'{(i0 + i) / 30:7.3f} direto {ninl:4d} vizinho {ninc:4d}', 'OK' if Hs[i] is not None else 'PERDIDO', file=sys.stderr)
        if Hs[i] is not None:
            last = i
        elif abs(i - last) > 6:
            break
        i += direction
# normaliza (H[2,2]=1)
Hs = [None if h is None else h / h[2, 2] for h in Hs]

# placa: leva cada quadro para o espaço da referência (+margem) e tira a mediana
T = np.array([[1, 0, margin], [0, 1, margin], [0, 0, 1]], float)
PW, PH = W + 2 * margin, H + 2 * margin
BLOB = int(os.environ.get('BLOB', '4000'))
def occl(img):
    # máscara do que NÃO é tela: legenda e manchas escuras grandes (o mascote) com folga
    m = np.full((H, W), 255, np.uint8); m[CAP_Y:] = 0
    if BLOB <= 0: return m
    dark = (img.max(2) < 60).astype(np.uint8)
    nl, lab, st, _ = cv2.connectedComponentsWithStats(dark)
    for k in range(1, nl):
        x, y, w, h, a = st[k]
        if a > BLOB:
            p = int(max(w, h) * 0.8)
            cv2.rectangle(m, (x - p, y - p), (x + w + p, y + h + int(2.2 * p)), 0, -1)
    return m
stack = []; valid = []
step = int(os.environ.get('STEP', max(1, n // 24)))
PF = float(os.environ.get('PLATE_FROM', '0')); PT = float(os.environ.get('PLATE_TO', '999'))
for i in range(0, n, step):
    if Hs[i] is None or not (PF <= (i0 + i) / 30 <= PT): continue
    inv = T @ np.linalg.inv(Hs[i])
    m = occl(F[i])
    stack.append(cv2.warpPerspective(F[i], inv, (PW, PH), flags=cv2.INTER_LINEAR, borderValue=0))
    valid.append(cv2.warpPerspective(m, inv, (PW, PH), flags=cv2.INTER_NEAREST, borderValue=0) > 0)
del F
stack = np.stack(stack); valid = np.stack(valid)
plate = np.zeros((PH, PW, 3), np.uint8); cover = valid.sum(0) >= 1
for y in range(0, PH, 64):
    blk = stack[:, y:y + 64].astype(np.float32); vm = valid[:, y:y + 64]
    blk[~vm] = np.nan
    with np.errstate(all='ignore'):
        med = np.nanmedian(blk, axis=0)
    plate[y:y + 64] = np.nan_to_num(med, nan=0).astype(np.uint8)
os.makedirs(ROOT + '/public/media/plates', exist_ok=True)
os.makedirs(ROOT + '/src/track', exist_ok=True)
hole = (~cover).astype(np.uint8) * 255
plate = cv2.inpaint(plate, hole, 5, cv2.INPAINT_TELEA) if os.environ.get('FILL') else plate
cv2.imwrite(ROOT + f'/public/media/plates/{name}.jpg', plate, [cv2.IMWRITE_JPEG_QUALITY, 92])
# matriz final por quadro: placa (com margem) -> tela
out = {'t0': t0, 'fps': 30, 'margin': margin, 'w': PW, 'h': PH,
       'H': [None if h is None else (h @ np.linalg.inv(T)).flatten().round(6).tolist() for h in Hs]}
json.dump(out, open(ROOT + f'/src/track/{name}.json', 'w'))
print('ok', name, n, 'quadros', sum(h is not None for h in Hs), 'rastreados', 'cobertura', cover.mean().round(3))
