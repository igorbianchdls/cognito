# resíduo de câmera: réplica -> original, homografia por ECC; uso: tres.py track.json k0 k1 [apply]
import numpy as np,cv2,json,sys
W,H=480,270; O=np.memmap('orig.rgb',np.uint8,'r').reshape(-1,H,W,3); R=np.memmap('rep.rgb',np.uint8,'r').reshape(-1,H,W,3)
P='VIDEO/src/track/'+sys.argv[1]; T=json.load(open(P)); k0,k1=int(sys.argv[2]),int(sys.argv[3]); off=int(round(T['t0']*30)); S=np.diag([4,4,1.]); 
M=json.load(open('VIDEO/src/track/mascot.json'))['segs']; ok=0; res={}
for k in range(k0,k1):
    a=cv2.cvtColor(np.array(R[k]),cv2.COLOR_RGB2GRAY); b=cv2.cvtColor(np.array(O[k]),cv2.COLOR_RGB2GRAY); m=np.full((H,W),255,np.uint8); m[232:]=0
    if 'ads2' in sys.argv[1] and 1599<=k<=1624: m[125:,52:]=0
    for g in M:
        if g['k0']<=k<g['k0']+len(g['v']): x,y,s=g['v'][k-g['k0']][:3]; cv2.circle(m,(int(x/4),int(y/4)),int(s*.62/4),0,-1)
    A=np.eye(3,dtype=np.float32)
    try:
        cc=0
        for f in (9,3): cc,A=cv2.findTransformECC(a,b,A,cv2.MOTION_HOMOGRAPHY,(3,120,1e-5),m,f)
    except cv2.error: continue
    G=S@A@np.linalg.inv(S); c=cv2.perspectiveTransform(np.float32([[[300,200],[1600,200],[300,850],[1600,850]]]),G)[0]-np.float32([[300,200],[1600,200],[300,850],[1600,850]])
    d=np.abs(c).max(); 
    if (k-k0)%6==0: print(k,round(cc,3),np.round(c.ravel(),1))
    if cc>.88 and d<110: res[k]=c.ravel(); ok+=1
print(ok,k1-k0)
if 'apply' in sys.argv:
    ks=sorted(res); F=np.array([[np.interp(k,ks,[res[q][j] for q in ks]) for j in range(8)] for k in range(ks[0],ks[-1]+1)])
    Q=np.float32([[300,200],[1600,200],[300,850],[1600,850]])
    for k,c in zip(range(ks[0],ks[-1]+1),F):
        G=cv2.getPerspectiveTransform(Q,Q+np.float32(c.reshape(4,2)))
        h=T['H'][k-off]
        if h: 
            N=G@np.array(h).reshape(3,3); N/=N[2,2]; T['H'][k-off]=[round(float(v),8) for v in N.ravel()]
    json.dump(T,open(P,'w'),separators=(',',':'))
