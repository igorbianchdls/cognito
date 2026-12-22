import numpy as np,cv2,json,sys,time
cv2.setNumThreads(1)
F=np.load('ring_f.npy',mmap_mode='r'); D='VIDEO/'; J=json.load(open(sys.argv[3] if len(sys.argv)>3 else D+'src/track/carousel.json')); a,b=int(sys.argv[1]),int(sys.argv[2])
tex={}; sq=np.float32([[0,0],[400,0],[400,400],[0,400]])
def T(n):
    if n not in tex: tex[n]=cv2.cvtColor(cv2.resize(cv2.imread(D+f'public/media/ring/{n}.jpg'),(400,400)),cv2.COLOR_BGR2GRAY)
    return tex[n]
out={}
for k in range(a,b):
    if k-2716>=len(F): break
    im=cv2.cvtColor(np.asarray(F[k-2716]),cv2.COLOR_BGR2GRAY); im=cv2.resize(im,(960,540),interpolation=cv2.INTER_AREA); Q=[np.float32(c[4:12]).reshape(4,2)/2 for c in J['f'][k-J['k0']]]; C=J['f'][k-J['k0']]
    for it in range(2):
      for i in reversed(range(len(C))):
        q=Q[i]; vis=np.zeros((540,960),np.uint8); cv2.fillConvexPoly(vis,q.astype(int),255)
        for j in range(i+1,len(C)):
            if C[j][2]>0: cv2.fillConvexPoly(vis,cv2.convexHull(Q[j]).astype(int),0)
        vis[478:532,300:660]=0; vis=cv2.erode(vis,np.ones((5,5),np.uint8)); ar=(vis>0).sum()
        if ar<900 or C[i][2]<=0: continue
        x0,y0=np.maximum(q.min(0)-50,0).astype(int); x1,y1=(q.max(0)+50).astype(int); x1=min(x1,960); y1=min(y1,540); o=np.float32([x0,y0])
        t=cv2.warpPerspective(T(C[i][0]),cv2.getPerspectiveTransform(sq,q-o),(int(x1-x0),int(y1-y0)),borderMode=cv2.BORDER_REPLICATE); m=vis[y0:y1,x0:x1]; s=im[y0:y1,x0:x1]
        if t.shape!=s.shape: continue
        best=None
        for dx in ((0,) if it else (0,-24,24)):
            A=np.float32([[1,0,dx],[0,1,0]])
            try:
                cc,A=cv2.findTransformECC(t,s,A,cv2.MOTION_AFFINE,(3,40,1e-3),m,11); cc,A=cv2.findTransformECC(t,s,A,cv2.MOTION_AFFINE,(3,40,1e-4),m,5)
            except cv2.error: continue
            if best is None or cc>best[0]: best=(cc,A)
        if best is None: continue
        cc,A=best; n=(q-o)@A[:,:2].T+A[:,2]+o; d=np.abs(n-q).max()
        if cc>.85 and d<75 and ar>1500 or cc>.93 and d<30: Q[i]=np.float32(n); out[f'{k}_{i}']=[round(float(cc),3),(n*2).ravel().round(1).tolist()]
json.dump(out,open(f'rr_{a}.json','w'))
