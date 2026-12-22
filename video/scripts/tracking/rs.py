import numpy as np,cv2,json,sys,glob,os
cv2.setNumThreads(1)
F=np.load('ring_f.npy',mmap_mode='r'); D='VIDEO/'; J=json.load(open(D+'src/track/carousel.json')); a,b=int(sys.argv[1]),int(sys.argv[2])
S=200; TX={os.path.basename(f)[:-4]:cv2.GaussianBlur(cv2.resize(cv2.imread(f),(S,S),interpolation=cv2.INTER_AREA),(0,0),2).astype(np.float32) for f in glob.glob(D+'public/media/ring/*.jpg')}; TX={n:v for n,v in TX.items()}
sq=np.float32([[0,0],[S,0],[S,S],[0,S]]); out={}
def zn(x): x=x-x.mean(); return x/(np.sqrt((x*x).sum())+1e-6)
for k in range(a,b):
    if k-2716>=len(F): break
    im=cv2.resize(np.asarray(F[k-2716]),(960,540),interpolation=cv2.INTER_AREA); C=J['f'][k-2716]; Q=[np.float32(c[4:12]).reshape(4,2)/2 for c in C]; bg=im[300:420,4:14].reshape(-1,3).mean(0)
    for i,c in enumerate(C):
        if c[2]<=0: continue
        v=np.zeros((540,960),np.uint8); cv2.fillConvexPoly(v,cv2.convexHull(Q[i]).astype(int),255)
        for j in range(i+1,len(C)):
            if C[j][2]>0: cv2.fillConvexPoly(v,cv2.convexHull(Q[j]).astype(int),0)
        v[478:532,300:660]=0; v[:2]=0; v=cv2.erode(v,np.ones((3,3),np.uint8)); ar=int((v>0).sum())
        if ar<60: continue
        px=im[v>0].astype(np.float32); isbg=float((np.abs(px-bg).max(1)<14).mean())
        H=cv2.getPerspectiveTransform(Q[i],sq); p=cv2.warpPerspective(im,H,(S,S)).astype(np.float32); m=cv2.warpPerspective(v,H,(S,S),flags=0)>0
        r=[ar,isbg]
        if m.sum()>300:
            A=p[m]; cc={}
            for n,t in TX.items():
                best=-1
                for dx in ((0,) if ar<2500 else (-24,-12,0,12,24)):
                    tt=np.roll(t,dx,1) if dx else t; best=max(best,float((zn(A.mean(1))*zn(tt[m].mean(1))).sum()))
                cc[n]=round(best,3)
            t=TX[c[0]][m]; r+=[cc,float(A.mean()/max(5,t.mean())),float(np.median(A.mean(1))/max(5,np.median(t.mean(1))))]
        out[f'{k}_{i}']=r
json.dump(out,open(f'rs_{a}.json','w'))
