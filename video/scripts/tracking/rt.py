import numpy as np,cv2,json,glob
F=np.load('ring_f.npy',mmap_mode='r'); J=json.load(open('VIDEO/src/track/carousel.json')); 
R={}
for f in glob.glob('rr_*.json'): R.update(json.load(open(f)))
S=400; mg=90; sq=np.float32([[0,0],[S,0],[S,S],[0,S]])+mg; W=S+2*mg; by={}
for key,(cc,q) in R.items():
    k,i=map(int,key.split('_')); c=J['f'][k-2716][i]; q=np.float32(q).reshape(4,2)
    if cc>.93: by.setdefault(c[0],[]).append((cv2.contourArea(q),k,i,q))
T=[]
for n in sorted(by):
    L=sorted(by[n],key=lambda x:-x[0])[:24:2]; st=[]
    for ar,k,i,q in L:
        v=np.full((1080,1920),255,np.uint8)
        for c in J['f'][k-2716][i+1:]:
            if c[2]>0: 
                h=np.float32(c[4:]).reshape(4,2); h=h.mean(0)+(h-h.mean(0))*1.16; cv2.fillConvexPoly(v,cv2.convexHull(h).astype(int),0)
        v[956:1066,600:1320]=0; H=cv2.getPerspectiveTransform(q,sq); w=cv2.warpPerspective(np.asarray(F[k-2716]),H,(W,W),flags=cv2.INTER_CUBIC).astype(np.float32); m=cv2.warpPerspective(v,H,(W,W),flags=0); w[m==0]=np.nan; st.append(w)
    t=np.nanmedian(st,0); np.save(f'fr/rt_{n}.npy',t); t=np.nan_to_num(t,nan=0).astype(np.uint8); cv2.rectangle(t,(mg,mg),(mg+S,mg+S),(0,0,255),1); cv2.putText(t,f'{n} {len(L)}',(5,30),0,1,(0,0,255),2); T.append(t)
while len(T)%5: T.append(T[0]*0)
cv2.imwrite('fr/r.jpg',np.vstack([np.hstack(T[i:i+5]) for i in range(0,len(T),5)]))
