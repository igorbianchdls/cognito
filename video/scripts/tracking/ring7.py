import json,os,numpy as np,cv2
from scipy.signal import savgol_filter
from scipy.interpolate import PchipInterpolator as PI
F=np.load('ring_f.npy',mmap_mode='r'); J=json.load(open('ring6.json')); g=np.array(J['g']); ks=J['ks']; K=len(ks); pairs=[tuple(p) for p in J['pairs']]; NP=len(pairs)
cx,Fo,Dd,r1,r2=g[:5]
SL=dict(BW=0,W=1,M=2,DH=3,GY=4,R=5,CY=6,TM=7,DH2=8,W2=9,DB=-1,B=-2,CU=-3,DH3=-4,GY2=-5)
ky=[2712,2718,2724,2730,2736,2744,2750,2756,2762,2768,2774,2780]; fy=PI(ky,[1.75,1.25,.74,.42,.29,.17,.12,.08,.04,.03,-.07,-.18]); fp=PI(ky,[24,20,15.7,8.6,5,2.5,1.6,.76,1,.44,.97,1.3]); fd=PI([2712,2724,2744,2750,2756,2780],[-.2,-.17,-.23,-.16,-.04,0])
ang={}
for (k,n) in pairs:
    if (k,n)==(2736,'DH'): continue
    ang.setdefault(k,{})[{'S8':8}.get(n,SL.get(n))]=float(np.degrees(g[6+2*K+pairs.index((k,n))]))
ang[2736][3]=6
def fullang(k):
    a=ang[k]; s=sorted(a); lo,hi=s[0],s[-1]; out={}
    for q in range(-5,10):
        if q in a: out[q]=a[q]
        elif q<lo: out[q]=a[lo]-13*(lo-q)
        elif q>hi: out[q]=a[hi]+13*(q-hi)
        else: out[q]=float(np.interp(q,s,[a[i] for i in s]))
    return out
FA={k:fullang(k) for k in ks if k<=2768}; FA[2774]={q:FA[2768][q]+3.7 for q in FA[2768]}; FA[2780]={q:FA[2768][q]+7.7 for q in FA[2768]}
FA[2718]={q:FA[2724][q]-50 for q in FA[2724]}; FA[2712]={q:FA[2724][q]-105 for q in FA[2724]}; kk=sorted(FA); fa={q:PI(kk,[FA[k][q] for k in kk]) for q in range(-5,10)}
def P(k,a,o,v,r1=r1,r2=r2):
    k_=min(k,2780); a=np.radians(a); dl=float(fd(k_)); y0=float(fy(k_)); p=np.radians(float(fp(k_))); rm=(r1+r2)/2; w=(r2-r1)/2*(1 if o else -1)
    X=rm*np.sin(a)+w*np.sin(a+dl); Z=-rm*np.cos(a)-w*np.cos(a+dl); Y=v/2; Y2=Y*np.cos(p)-Z*np.sin(p); Z2=Y*np.sin(p)+Z*np.cos(p); f=Fo/(Dd+Z2)
    return [cx+X*f,540+(Y2+y0)*f],Dd+Z2
up=PI([2716,2780,2784,2788,2792,2798,2803],[0,0,-91,-203,-421,-665,-900])
def ringq(k,a,**kw):
    c=[];z=[]
    for o,v in ((0,-1),(1,-1),(1,1),(0,1)):   # interno->externo
        q,d=P(k,a,o,v,**kw); c.append(q); z.append(d)
    c=np.array(c); c[:,1]+=float(up(k)); return c,float(np.mean(z))
# rastreios SIFT
R={int(k):v for k,v in json.load(open('ring1.json')).items()}; TR={}
for n,(a,b,mn) in dict(B=(2756,2836,20),W=(2776,2836,18),CU=(2784,2837,14),M=(2794,2838,9),IW=(2793,2838,18)).items():
    q=[(k,np.array(R[k][n][0]).ravel()) for k in range(a,b+1) if n in R.get(k,{}) and R[k][n][1]>=mn and R[k][n][2]==0]
    kk_=np.array([x[0] for x in q]); V=np.array([x[1] for x in q])
    keep=[abs(V[i]-np.median(V[abs(kk_-kk_[i])<=3],0)).max()<60 for i in range(len(q))]; kk_,V=kk_[keep],V[keep]
    gr=np.arange(kk_[0],kk_[-1]+1); W=np.stack([np.interp(gr,kk_,V[:,j]) for j in range(8)],1); W=savgol_filter(W,7,2,axis=0); TR[n]={int(k):W[i].reshape(4,2) for i,k in enumerate(gr)}; print(n,gr[0],gr[-1],len(kk_))
CROP=dict(B=(0,.885,.095,1),IW=(0,.965,.03,1),CU=(0,.965,.0,.985),W=(0,.98,.0,.975),M=(0,1,.0,1))
for n in TR:
    x0,x1,y0_,y1=CROP[n]; r=np.float32([[x0,y0_],[x1,y0_],[x1,y1],[x0,y1]])
    for k in TR[n]: TR[n][k]=cv2.perspectiveTransform(r[None],cv2.getPerspectiveTransform(np.float32([[0,0],[1,0],[1,1],[0,1]]),np.float32(TR[n][k])))[0].astype(float)
_q=1920/908.5; mk={2784:((0,511),[(590,660),(776,650),(788,880),(600,850)]),2788:((908,511),[(1480,662),(1672,650),(1692,870),(1490,850)]),2792:((0,1022),[(577,1155),(768,1132),(783,1333),(592,1345)])}
mk={k:(np.array(c,float)-o)*_q for k,(o,c) in mk.items()}; f0=min(TR['M']); mk[f0]=TR['M'][f0]; kk0=sorted(mk)
for k in range(2784,f0): TR['M'][k]=np.array([[np.interp(k,kk0,[mk[a][i,j] for a in kk0]) for j in (0,1)] for i in range(4)])
C0=np.array([860,704.])
for n in TR:
    e=max(TR[n]); L=TR[n][e]
    V=(TR[n][e]-TR[n][e-3])/3
    for k in range(e+1,2847):
        u=(k-2834)/6; s=np.interp(k,[2834,2836,2838,2840,2843,2846],[1,.93,.8,.67,.5,.4]); s0=np.interp(e,[2834,2836,2838,2840],[1,.93,.8,.67]); TR[n][k]=C0+(L-C0)*s/s0 if k>2834 else L+V*(k-e)
# texturas extra
OUT='VIDEO/public/media/ring'; os.makedirs(OUT,exist_ok=True); S=500; sq=np.float32([[0,0],[S,0],[S,S],[0,S]]); q=1920/908.5
def tex(n,k,c,gain=1.):
    im=cv2.warpPerspective(np.asarray(F[k-2716]),cv2.getPerspectiveTransform(np.float32(c),sq),(S,S),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE); cv2.imwrite(f'{OUT}/{n}.jpg',np.clip(im*gain,0,255).astype(np.uint8),[1,92])
for n in ('IW','B','M','CU','W','DB','BW','GY','R','DH'): (lambda im,c: cv2.imwrite(f'{OUT}/{n}.jpg',cv2.resize(im[int(c[2]*S):int(c[3]*S),int(c[0]*S):int(c[1]*S)],(S,S),interpolation=2),[1,93]))(cv2.imread(f'fr/tex_{n}.png'),CROP.get(n,(0,.975,0,1) if n=='BW' else (0,1,0,1)))
o=lambda ox,oy,p:(np.float32(p)-[ox,oy])*q
tex('TM',2784,o(0,511,[(455,617),(501,628),(501,805),(455,810)]),1.5); tex('CG',2788,o(908,511,[(1276,588),(1330,575),(1330,768),(1276,765)]),1.6); tex('CY',2731,o(908,0,[(1550,250),(1748,280),(1735,560),(1560,530)]))
# monta
img=dict(DH2='DH',DH3='DH',W2='W',GY2='GY'); fr={}
bright=lambda a:float(np.clip(.42+.9*abs(np.sin(np.radians(a)))**.6,.4,1.1))
for k in range(2716,2847):
    L=[]
    blur=float(np.interp(k,[2716,2724,2730,2736,2744,2748],[11,5,3,1.6,.5,0])); ob=float(np.interp(k,[2834,2840,2846],[0,8,14]))
    for n,s in SL.items():
        tr=TR.get(n,{}).get(k); w=0
        if n in TR and tr is not None: w=1
        elif n in TR and k>max(2780,0) and n!='M' : tr=None
        a=float(fa[s](min(k,2780))); c,z=ringq(k,a)
        if s<0: c=c[[1,0,3,2]]   # à esquerda a borda externa vem primeiro
        if a>0 and s<0: pass
        el=np.interp(k,[2724,2736,2744,2750,2756,2762,2774],[20,125,163,163,190,190,205]); er=np.interp(k,[2724,2736,2744,2750,2756,2762,2774],[1900,1840,1770,1735,1702,1720,1725])
        c=c.copy(); c[:,0]+=max(0,el-c[:,0].min())-max(0,c[:,0].max()-er)
        if n in TR and min(TR[n])>k:
            f=min(TR[n]); g_=np.clip((k-(f-8))/8,0,1)
            if k>f-8: c=c*(1-g_)+(TR[n][f]-(0 if n not in('M',) else 0))*g_
        if w: c=tr
        if k>2803 and not w: continue
        if k>2780 and not w and n in ('CY','R','GY','DH','DH2','W2','CU','DH3','GY2'): continue
        zz=z if k<2781 else (z if not w else {'M':7.4,'IW':8.6,'B':6.6,'CU':6.7,'W':6.4}[n])
        if abs(a)>100: continue
        L.append([img.get(n,n),round(zz,2),round(1 if w else bright(a),2),round(np.interp(k,[2834,2838,2840,2843],[1,.7,.42,0]) if w else 1,2),round(ob if k>2830 else blur,1),*[round(float(x)) for x in c.ravel()]])
    if k in TR['IW']: L.append(['IW',8.6,1,round(float(np.interp(k,[2793,2795,2834,2838,2840,2843],[.6,1,1,.7,.42,0])),2),round(ob,1),*[round(float(x)) for x in TR['IW'][k].ravel()]])
    # retratos do fundo
    if 2748<=k<=2803:
        yb=float(up(k)); j=min(k,2780); y0=np.interp(j,[2748,2762,2768,2780],[395,355,340,237]); lx=np.interp(j,[2748,2762,2780],[170,192,220]); rx=1912-lx+2
        for x0,x1,m in ((lx,lx+460,0),(rx,rx-460,1)):
            c=np.array([[x0,y0+yb-6],[x1,y0+yb+30],[x1,y0+yb+455],[x0,y0+yb+475]]); 
            if m: c=c[[1,0,3,2]]
            L.append(['DH',9.2,1,1,0,*[round(float(x)) for x in c.ravel()]])
    if 2744<=k<=2803:
        for i,(n,b0) in enumerate((('DB',-142),('GY',-168),('TM',165),('R',140),('DH',188))):
            a=b0+(min(k,2780)-2762)*1.0; c,z=ringq(k,a,r1=.25,r2=1.3)
            if n in('TM','R'): pass
            else: c=c[[1,0,3,2]]
            L.append([n,round(z,2),.5,1,0,*[round(float(x)) for x in c.ravel()]])
    L.sort(key=lambda r:-r[1]); fr[k]=[[r[0],*r[2:]] for r in L]
json.dump(dict(k0=2716,f=[fr[k] for k in range(2716,2847)]),open('VIDEO/src/track/carousel.json','w'),separators=(',',':'))
# prévia offline
T={n[:-4]:cv2.imread(f'{OUT}/{n}') for n in os.listdir(OUT)}
def draw(k):
    im=np.full((1080,1920,3),(240,249,254),np.uint8).astype(np.float32); m0=np.zeros((S,S),np.float32); cv2.rectangle(m0,(50,0),(449,499),1,-1); cv2.rectangle(m0,(0,50),(499,449),1,-1)
    for x,y in((50,50),(449,50),(50,449),(449,449)): cv2.circle(m0,(x,y),50,1,-1)
    for n,b,o_,bl,*c in fr[k]:
        try: H=cv2.getPerspectiveTransform(sq,np.float32(c).reshape(4,2))
        except: continue
        a=cv2.warpPerspective(m0,H,(1920,1080))[...,None]*o_; im=im*(1-a)+np.clip(cv2.warpPerspective(T[n],H,(1920,1080)).astype(np.float32)*b,0,255)*a
    return im.astype(np.uint8)
r=[]
for k in (2724,2730,2736,2744,2750,2756,2762,2768,2774,2780,2784,2788,2792,2798,2806,2838): r.append(np.hstack([cv2.resize(np.asarray(F[k-2716]),(480,270)),cv2.resize(draw(k),(480,270))])); cv2.putText(r[-1],str(k),(5,20),0,.6,(0,0,255),2)
cv2.imwrite('fr/m.jpg',np.vstack([np.hstack(r[i:i+2]) for i in range(0,16,2)]),[1,86])
