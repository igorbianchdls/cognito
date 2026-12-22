from pt import *
import pickle
C=Clip(811,824); g={k:cv2.cvtColor(C[k],cv2.COLOR_BGR2GRAY) for k in range(811,824)}
L={804:(124.4,285.3),805:(97.7,227.3),806:(76.4,179.5),807:(58.6,139.3),808:(43.5,104.3),809:(30.5,73.7),810:(19,46.65),811:(0,0),812:(-7.9,-20.4),813:(-15.1,-39),814:(-21.4,-56.1),815:(-27.2,-71.9),816:(-32.3,-86.4),803:(163,363),802:(213,463),801:(410,746)}
O={816:(0,0),817:(-5,-16),818:(-9,-30),819:(-13,-43),820:(-17,-56),821:(-22,-78),822:(-24,-88)}
T=lambda x,y:np.array([[1,0,x],[0,1,y],[0,0,1.]])
m=np.zeros((1080,1920),np.uint8); m[20:330,40:900]=255   # logo+Overview no quadro 822
M=T(24,88)[:2].astype(np.float32); pos={822:np.eye(3)}
for k in range(821,815,-1):
    M=T(O[k][0]+24,O[k][1]+88)[:2].astype(np.float32) if k==821 else (T(O[k][0]-O[k+1][0],O[k][1]-O[k+1][1])@np.vstack([M,[0,0,1]]))[:2].astype(np.float32)
    cc,M=cv2.findTransformECC(g[822],g[k],M,cv2.MOTION_AFFINE,(3,60,1e-6),m,7); pos[k]=np.vstack([M.astype(float),[0,0,1]]); print(k,round(cc,4),np.round(M,3).tolist())
for k in range(801,816): pos[k]=T(L[k][0]-L[816][0],L[k][1]-L[816][1])@pos[816]
pickle.dump(pos,open('daPos.pkl','wb'))
