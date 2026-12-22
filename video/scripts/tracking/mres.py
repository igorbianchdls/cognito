import numpy as np,cv2,json,sys
W,H=480,270; O=np.memmap('orig.rgb',np.uint8,'r').reshape(-1,H,W,3); R=np.memmap('rep.rgb',np.uint8,'r').reshape(-1,H,W,3)
P='VIDEO/src/track/mascot.json'; m=json.load(open(P)); apply='apply' in sys.argv; only=[int(a) for a in sys.argv[1:] if a.isdigit()]
from math import *
for i,g in enumerate(m['segs']):
    if only and i not in only: continue
    D=[]; 
    for j,(x,y,s,r,*_) in enumerate(g['v']):
        k=g['k0']+j; D.append([np.nan]*5)
        if s/4<20 or k>=len(O): continue
        a=cv2.cvtColor(np.array(R[k]),cv2.COLOR_RGB2GRAY); b=cv2.cvtColor(np.array(O[k]),cv2.COLOR_RGB2GRAY)
        M=np.zeros((H,W),np.uint8); cv2.ellipse(M,(int(x/4),int(y/4)),(int(s*.41/4),int(s*.5/4)),r,0,360,255,-1); M[238:]=0
        if M.any()==0 or (M>0).sum()<400: continue
        try: cc,A=cv2.findTransformECC(a,b,np.float32([[1,0,0],[0,1,0]]),cv2.MOTION_AFFINE,(3,150,1e-5),M,5)
        except cv2.error: continue
        if cc<.86: continue
        c=A@np.array([x/4,y/4,1]); sy=hypot(A[0,1],A[1,1]); sx=hypot(A[0,0],A[1,0]); ro=degrees(atan2(A[1,0]-A[0,1],A[0,0]+A[1,1]))
        if abs(ro)>12 or not .75<sy<1.3: continue
        D[-1]=[c[0]*4-x,c[1]*4-y,sy,sx/sy,ro]
    D=np.array(D); ok=~np.isnan(D[:,0]); print(i,g['k0'],ok.sum(),len(D),'mediana',np.round(np.nanmedian(D,0),3) if ok.any() else None)
    for j in range(0,len(D),max(1,len(D)//12)): print('  ',g['k0']+j,np.round(D[j],2))
    if apply and ok.sum()>5:
        idx=np.where(ok)[0]; F=np.array([np.interp(np.arange(len(D)),idx,D[idx,c]) for c in range(5)]).T
        F=np.array([np.median(F[max(0,j-1):j+2],0) for j in range(len(F))]); F=np.array([F[max(0,j-1):j+2].mean(0) for j in range(len(F))])
        g['v']=[[round(float(v),3) for v in (x+f[0],y+f[1],s*f[2],r+f[4],(q[0] if q else 1)*f[3])] for (x,y,s,r,*q),f in zip(g['v'],F)]
if apply: json.dump(m,open(P,'w'),separators=(',',':'))
