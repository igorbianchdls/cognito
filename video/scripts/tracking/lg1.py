from pt import *
import os
from scipy.optimize import least_squares
C=Clip(236,336); W=0.5
# --- placa frontal provisória (quadro 271) e rastreio da face em 236..263
x0,y0,s0=687,265,547
src=C[271][y0:y0+s0,x0:x0+s0]; TT=cv2.cvtColor(cv2.resize(src,(500,500)),cv2.COLOR_BGR2GRAY)
sat=lambda im:(im[...,2].astype(int)-im[...,0]).clip(0,255).astype(np.uint8)   # amarelo alto, creme/preto/roxo baixo
def lab(im): # canal que distingue amarelo, preto, creme e roxo
    g=im.astype(np.float32); y=np.clip((g[...,2]-g[...,0])/200,0,1); d=1-np.clip(g.max(2)/255,0,1); return np.clip(110+140*y-108*np.clip(d*1.6,0,1),0,255).astype(np.uint8)
TL=cv2.GaussianBlur(lab(cv2.resize(src,(500,500))),(0,0),2);
cv2.imwrite("fr/o.jpg",TL); m=np.zeros((500,500),np.uint8); m[4:496,4:496]=255
q=np.float32([[0,0],[500,0],[500,500],[0,500]])
# cantos iniciais do quadro 263 (px 1920)
c0=np.float32([[675,255],[1245,222],[1258,840],[668,860]]); H=cv2.getPerspectiveTransform(q,c0); G={}
S=np.diag([.5,.5,1.])
for k in range(263,236,-1):
    I=cv2.GaussianBlur(lab(cv2.resize(C[k],(960,540),interpolation=cv2.INTER_AREA)),(0,0),1.5); I[485:,300:660]=I[480,480] if k<262 else I[485:,300:660]
    best=None
    prev=G.get(k+1,H); inits=[prev]
    if k+2 in G: 
        p1=cv2.perspectiveTransform(q[None],G[k+1])[0]; p2=cv2.perspectiveTransform(q[None],G[k+2])[0]; inits.append(cv2.getPerspectiveTransform(q,2*p1-p2))
    for M0 in inits:
        for gs in (15,5):
            try: cc,M=cv2.findTransformECC(TL,I,(S@M0/(M0[2,2])).astype(np.float32),cv2.MOTION_HOMOGRAPHY,(3,60,1e-5),None,gs)
            except cv2.error as e:
                if k==263: print(str(e)[:200])
                continue
            if best is None or cc>best[0]: best=(cc,np.linalg.inv(S)@M)
    if best is None: print(k,'falhou'); G[k]=inits[-1]; continue
    G[k]=best[1]/best[1][2,2]; print(k,round(best[0],3),np.round(cv2.perspectiveTransform(q[None],G[k])[0].ravel()).astype(int).tolist())
import pickle; pickle.dump(G,open('tile.pkl','wb'))
