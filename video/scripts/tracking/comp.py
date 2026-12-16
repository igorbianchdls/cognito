"""placa = mediana (base) + quadros nítidos por cima, em ordem. uso: comp.py nome base.jpg t1 t2 ...  (o último fica por cima)
cada quadro entra só onde é válido (fora da legenda), com borda suavizada; ROI opcional via env ROI=x0,y0,x1,y1 por quadro separado por ';'"""
import sys, json, subprocess, os, numpy as np, cv2
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
name, base = sys.argv[1], sys.argv[2]; ts=[float(x) for x in sys.argv[3:]]
J=json.load(open(ROOT + f'/src/track/{name}.json'))
P=cv2.imread(base).astype(np.float32)
rois=os.environ.get('ROI','').split(';')
for j,t in enumerate(ts):
    raw=subprocess.run(['ffmpeg','-v','error','-ss',f'{t:.4f}','-i',ROOT + '/public/reference.mp4','-frames:v','1','-f','rawvideo','-pix_fmt','bgr24','-'],capture_output=True).stdout
    F=np.frombuffer(raw,np.uint8).reshape(1080,1920,3)
    k=int(round((t-J['t0'])*30)); Hm=np.array(J['H'][k]).reshape(3,3)
    inv=np.linalg.inv(Hm)
    w=cv2.warpPerspective(F,inv,(J['w'],J['h']),flags=cv2.INTER_CUBIC).astype(np.float32)
    m=np.zeros((1080,1920),np.float32); m[8:950,8:1912]=1
    mw=cv2.warpPerspective(m,inv,(J['w'],J['h']))
    if j<len(rois) and rois[j]:
        x0,y0,x1,y1=map(int,rois[j].split(',')); r=np.zeros_like(mw); r[y0:y1,x0:x1]=1; mw*=r
    mw=cv2.GaussianBlur(mw,(31,31),8)[...,None]
    P=P*(1-mw)+w*mw
cv2.imwrite(ROOT + f'/public/media/plates/{name}.jpg',P.clip(0,255).astype(np.uint8),[cv2.IMWRITE_JPEG_QUALITY,93])
cv2.imwrite('p.jpg',cv2.resize(P.clip(0,255).astype(np.uint8),(1260,840)))
