import subprocess,json,re,numpy as np,cv2
V='VIDEO/'
MT={int(k):v for k,v in json.load(open('mt.json')).items()}
caps=re.findall(r'\[([\d.]+), ([\d.]+), "(.*?)"\],',open(V+'src/timeline.ts').read()); HW=[]
for i in range(len(caps)):
    t=cv2.imread(f'capt/{i}.png',0); xs=np.where(t.max(0)>128)[0]; HW.append((xs[-1]-xs[0])/2+22)
class Clip:
    def __init__(s,k0,k1):
        s.k0,s.k1=k0,k1
        b=subprocess.run(['ffmpeg','-v','error','-ss',f'{max(0,k0/30-.012):.4f}','-i',V+'public/reference.mp4','-frames:v',str(k1-k0+1),'-f','rawvideo','-pix_fmt','bgr24','-'],capture_output=True).stdout
        s.F=np.frombuffer(b,np.uint8).reshape(-1,1080,1920,3)
    def __getitem__(s,k): return s.F[k-s.k0]
def capbox(k,pad=6):
    for i,(a,e,_) in enumerate(caps):
        if float(a)-.01<=k/30<float(e)-.01: return int(960-HW[i]-pad),972-pad,int(960+HW[i]+pad),1057+pad
def mask(k,mascot=False,extra=()):
    m=np.full((1080,1920),255,np.uint8); c=capbox(k)
    if c: m[c[1]:c[3],c[0]:c[2]]=0
    if mascot:
        v=MT.get(k) or next((MT[q] for d in range(1,6) for q in (k-d,k+d) if q in MT),None)
        if v: cv2.circle(m,(int(v[0]),int(v[1])),int(v[2]*.62),0,-1)
    for x0,y0,x1,y1 in extra: m[max(0,y0):y1,max(0,x0):x1]=0
    return m
lk=dict(winSize=(31,31),maxLevel=5)
def fb(a,b,p,th=.8):
    q,s1,_=cv2.calcOpticalFlowPyrLK(a,b,p,None,**lk); r,s2,_=cv2.calcOpticalFlowPyrLK(b,a,q,None,**lk)
    ok=(s1[:,0]>0)&(s2[:,0]>0)&(np.abs(r-p).max((1,2))<th); return p[ok],q[ok]
def fit(p,q,sim,th=1.5):
    if len(p)<8: return None,0
    if sim:
        M,i=cv2.estimateAffinePartial2D(p,q,method=cv2.RANSAC,ransacReprojThreshold=th)
        return (None,0) if M is None else (np.vstack([M,[0,0,1]]),int(i.sum()))
    M,i=cv2.findHomography(p,q,cv2.RANSAC,th); return (None,0) if M is None else (M,int(i.sum()))
def track(C,ref,ka,kb,mf,sim=False,reg=True,verbose=5):
    """H[k]: quadro ref -> quadro k. Encadeia LK e recola no quadro ref para não acumular deriva."""
    g=lambda k: cv2.cvtColor(C[k],6); G={ref:np.eye(3)}; R=g(ref); mr=mf(ref)
    for d in (1,-1):
        H=np.eye(3); k=ref
        while ka<=k+d<=kb:
            a,b=g(k),g(k+d); p=cv2.goodFeaturesToTrack(a,1500,.004,7,mask=mf(k)); p,q=fb(a,b,p); M,n=fit(p,q,sim)
            if M is None: print('perdeu',k+d); break
            H=M@H; H/=H[2,2]; k+=d; n2=0
            if reg:
                W=cv2.warpPerspective(b,np.linalg.inv(H),(1920,1080)); mm=cv2.warpPerspective(mf(k),np.linalg.inv(H),(1920,1080)); mm=cv2.erode(cv2.bitwise_and(mm,mr),np.ones((25,25)))
                p=cv2.goodFeaturesToTrack(R,1500,.004,7,mask=mm)
                if p is not None and len(p)>30:
                    p,q=fb(R,W,p,.6); M,n2=fit(p,q,sim)
                    if M is not None and n2>40: H=H@M; H/=H[2,2]
            G[k]=H.copy()
            if verbose and k%verbose==0: print(k,n,n2,cv2.perspectiveTransform(np.float32([[[0,0],[1920,0],[960,1080]]]),H)[0].round().astype(int).tolist())
    return G
def compose(C,G,frames,mf,off,size,S=1.,er=11,fill=(255,255,255)):
    """frames: [(k,peso)]; pesos muito diferentes = prioridade."""
    A=np.array([[S,0,off[0]*S],[0,S,off[1]*S],[0,0,1.]]); w_,h_=int(size[0]*S),int(size[1]*S); acc=np.zeros((h_,w_,3)); w=np.zeros((h_,w_))
    for k,wt in frames:
        M=A@np.linalg.inv(G[k]); m=mf(k); m[:3]=0;m[-3:]=0;m[:,:3]=0;m[:,-3:]=0; m=cv2.erode(m,np.ones((er,er)))
        a=cv2.warpPerspective(m,M,(w_,h_))/255.*wt; acc+=cv2.warpPerspective(C[k],M,(w_,h_),flags=cv2.INTER_LANCZOS4)*a[...,None]; w+=a
    P=acc/np.maximum(w,1e-16)[...,None]; P[w<1e-15]=fill; return np.clip(P,0,255).astype(np.uint8),w
def save(name,G,off,size,extra={}):
    ks=sorted(G); T=np.array([[1,0,-off[0]],[0,1,-off[1]],[0,0,1.]])
    H=[[round(float(x),7) for x in ((G[k]@T)/(G[k]@T)[2,2]).ravel()] for k in range(ks[0],ks[-1]+1)]
    json.dump(dict(t0=ks[0]/30,fps=30,margin=off[0],w=size[0],h=size[1],H=H,**extra),open(V+f'src/track/{name}.json','w'),separators=(',',':'))
