import numpy as np,cv2,json,glob
F=np.load('ring_f.npy',mmap_mode='r'); V='VIDEO/'; P=V+'src/track/carousel.json'; J=json.load(open(P)); D=V+'public/media/ring/'; f=2900/2473.
Q=dict(B=[(50,80),(418,80),(418,462),(48,475)],BW=[(68,93),(411,86),(412,434),(68,434)],CU=[(49,70),(410,63),(420,415),(52,427)],DB=[(24,83),(400,81),(402,414),(30,418)],IW=[(50,82),(410,77),(413,437),(50,444)],M=[(62,82),(415,82),(418,416),(70,436)],W=[(72,72),(420,74),(420,420),(70,420)])
S=400;mg=90; R={}
for g in glob.glob('rr_*.json'): R.update(json.load(open(g)))
R={k:v for k,v in R.items() if v[0]>.85}
for n,q in Q.items():
    q=np.float32(q)*f; t=np.load(f'fr/rt_{n}.npy'); old=cv2.resize(cv2.imread(D+n+'.jpg'),(S,S)).astype(np.float32); base=cv2.copyMakeBorder(old,mg,mg,mg,mg,cv2.BORDER_REPLICATE)
    h=np.isnan(t).any(2); h=cv2.dilate(h.astype(np.uint8),np.ones((5,5)))>0; g=np.nanmedian(t[mg:-mg,mg:-mg])/np.median(base[mg:-mg,mg:-mg]) if h.any() else 1; t=np.where(h[...,None],base*g,t)
    im=cv2.warpPerspective(np.clip(t,0,255).astype(np.uint8),cv2.getPerspectiveTransform(q,np.float32([[0,0],[S,0],[S,S],[0,S]])),(S,S),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE); cv2.imwrite(D+n+'x.jpg',im,[1,94])
    acc=set(R)
    for k,cs in enumerate(J['f']):
        for i,c in enumerate(cs):
            if c[0]!=n: continue
            # quadros próximos com ajuste de conteúdo aceito
            near=min([abs(int(s.split('_')[0])-2716-k) for s in acc if J['f'][int(s.split('_')[0])-2716][int(s.split('_')[1])][0]==n and abs(J['f'][int(s.split('_')[0])-2716][int(s.split('_')[1])][4]-c[4])<220] or [99]); w=float(np.clip(1-(near-1)/9,0,1)) if near else 1.
            o=np.float32(c[4:12]).reshape(4,2); H=cv2.getPerspectiveTransform(np.float32([[0,0],[S,0],[S,S],[0,S]]),o); e=cv2.perspectiveTransform((q-mg)[None],H)[0]; c[4:12]=[round(float(v),1) for v in (o+(e-o)*w).ravel()]; c[0]=n+'x'
# cartão DH do fundo à esquerda (2782-2797): partida manual + ECC
for k in range(2736,2804):
    for c in J['f'][k-2716]:
        if c[0]=='TM' and c[4]<900 and k>=2736: c[0]='DH'
dh=cv2.cvtColor(cv2.resize(cv2.imread(D+'DH.jpg'),(S,S)),cv2.COLOR_BGR2GRAY); sq=np.float32([[0,0],[S,0],[S,S],[0,S]]); res={}
def fit(k,q):
    im=cv2.cvtColor(np.asarray(F[k-2716]),cv2.COLOR_BGR2GRAY); im=cv2.resize(im,(960,540),interpolation=3); v=np.zeros((540,960),np.uint8); cv2.fillConvexPoly(v,(q/2).astype(int),255); cs=J['f'][k-2716]
    for c in cs:
        if c[0] in('Bx','CUx','IWx'): h=np.float32(c[4:]).reshape(4,2)/2; h=h.mean(0)+(h-h.mean(0))*1.06; cv2.fillConvexPoly(v,h.astype(int),0)
    v=cv2.erode(v,np.ones((9,9))); t=cv2.warpPerspective(dh,cv2.getPerspectiveTransform(sq,np.float32(q/2)),(960,540),borderMode=1)
    try: cc,A=cv2.findTransformECC(t,im,np.float32([[1,0,0],[0,1,0]]),2 if 0 else cv2.MOTION_AFFINE,(3,80,1e-4),v,11)
    except cv2.error: return 0,q
    return cc,((q/2)@A[:,:2].T+A[:,2])*2
q0=np.float32([[258,5],[715,55],[715,480],[258,520]]); 
c0,q=fit(2790,q0); print('DH 2790',round(c0,3),q.round().tolist()); res[2790]=q
for d in (1,-1):
    q=res[2790]; v=np.zeros_like(q)+np.float32([0,-50 if d>0 else 40])
    for k in range(2790+d,2790+d*8,d):
        cc,n=fit(k,q+v)
        if cc<.8: break
        v=n-q; q=n; res[k]=n; print(k,round(cc,3),n.round().ravel().tolist())
json.dump({k:v.ravel().tolist() for k,v in res.items()},open('dhl.json','w')); json.dump(J,open(P,'w'),separators=(',',':'))
