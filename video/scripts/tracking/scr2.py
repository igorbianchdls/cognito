from pt import *
import pickle
W,E=pickle.load(open('scrW.pkl','rb')); S=pickle.load(open('scrS.pkl','rb')); T=pickle.load(open('scrT.pkl','rb'))
CW=Clip(2203,2233); C=Clip(2233,2343); L=[]
for k in range(2217,2231):
    M=np.linalg.inv(W[k])@E[k]; q=cv2.perspectiveTransform(np.float32([[[900,150]]]),M)[0,0]; L.append((k,round(float(q[0]),1),round(float(q[1]),1)))
print('rolagem janela',L)

from scipy.ndimage import distance_transform_edt as edt
def paint(C,G,ks,mf,off,size,feather=14):
    R=np.full((size[1],size[0],3),255.); V=np.zeros(size[::-1],bool); A=np.array([[1,0,off[0]],[0,1,off[1]],[0,0,1.]])
    for k in ks:
        M=A@np.linalg.inv(G[k]); m=mf(k); m[:3]=0;m[-3:]=0;m[:,:3]=0;m[:,-3:]=0
        a=cv2.warpPerspective(m,M,size)>250; f=cv2.warpPerspective(C[k],M,size,flags=cv2.INTER_LANCZOS4); w=np.clip(edt(a)/feather,0,1); w[a&~V]=1; w[~a]=0
        R+=(f-R)*w[...,None]; V|=a
    return np.clip(R,0,255).astype(np.uint8),V
dy={k:y-155.3 for k,x,y in L}; dy.update({2216:28,2215:28.7,2214:29.2,2213:29.8,2212:30.2,2211:30.5})
N=np.array([[1/1.0128,0,12.2/1.0128],[0,1/1.0128,7.2/1.0128*1.0],[0,0,1.]]); N[1,2]=155.3-150/1.0128
E2={k:W[k]@np.array([[1,0,0],[0,1,d],[0,0,1.]])@N for k,d in dy.items()}
# janela: quadro 2224 e, sob a legenda, o 2211 com o branco igualado
P,_=paint(CW,W,[2229,2226,2224],lambda k:mask(k),(0,0),(1920,1080),3); p2,_=paint(CW,W,[2211],lambda k:mask(k),(0,0),(1920,1080),3)
r=(slice(930,1026),slice(800,1125)); g=np.median(p2[1000:1020,1130:1300].reshape(-1,3),0); k0=np.percentile(p2[60:80,740:900].reshape(-1,3),2,axis=0)
q=p2[r].astype(float)*253/g; P[r]=np.clip(q,0,253)
P[95:900,560:1700]=253
cv2.imwrite(V+'public/media/plates/scrW.jpg',P,[1,93]); save('scrW',W,(0,0),(1920,1080))
Q,_=paint(CW,E2,[2213,2214,2216,2217]+list(range(2218,2231)),lambda k:mask(k,extra=[(0,0,1920,int(cv2.perspectiveTransform(np.float32([[[900,97]]]),W[k])[0,0,1])),(0,0,560,1080),(1600,0,1920,1080)]),(0,300),(1920,800),4); cv2.imwrite(V+'public/media/plates/scrE.jpg',Q,[1,93])
print('E dy',{k:round(v,1) for k,v in dy.items()})
bx=lambda k:int(np.interp(k,[2232,2234,2238,2250,2259,2268,2277,2286,2343],[235,215,200,180,205,255,275,285,240]))
A,va=paint(C,S,[2239,2250,2258,2262,2266,2270,2275,2342,2320,2310,2290,2300],lambda k:mask(k,extra=[(bx(k)+75,0,1920,1080)]),(100,140),(560,1600),6)
for x in range(520):
    v=np.where(va[:,x])[0]
    if len(v): A[v[-1]-6:,x]=A[v[-1]-14:v[-1]-6,x].mean(0)
for y in range(200,1600):
    v=np.where(va[y])[0]
    if len(v) and v[0]>2: A[y,:v[0]+5]=(251,248,248)
A[1200:,:70]=(251,248,248); A[A.min(2)>=254]=253
cv2.imwrite(V+'public/media/plates/scrS.jpg',A,[1,93]); save('scrS',S,(100,140),(560,1600))
off=(0,900); size=(1960,2900)
def mt(k): return mask(k,extra=[(0,0,380,1080),(0,0,1920,25 if k>2238 else 75)]+([(0,1015,1920,1080)] if k>2325 else []))
R,_=paint(C,T,range(2235,2344),mt,off,size,8); R[:,:400]=253; cv2.imwrite(V+'public/media/plates/scrT.jpg',R,[1,93]); save('scrT',T,off,size)
rev=[]
for k in range(2233,2344,3):
    M=T[k]@np.array([[1,0,-off[0]],[0,1,-off[1]],[0,0,1.]]); w=255.-cv2.warpPerspective(R,M,(1920,1080),borderValue=(255,255,255)).mean(2); f=255.-C[k].astype(float).mean(2)
    m=mt(k)>0; w[~m]=0; f[~m]=0; w,f=np.clip(w-6,0,None),np.clip(f-6,0,None)
    r=[]
    for y in range(80,1075,14):
        s=w[y:y+14,420:1500].sum()
        if s>2500: r.append((y+7,f[y:y+14,420:1500].sum()/s))
    lo=[y for y,a in r if a>.75]; mid=[y for y,a in r if .25<a<=.75]; hi=[y for y,a in r if a<.12]
    y1=max(lo) if lo else 0; Y=[y for y in hi if y>y1]; y0=min(Y) if Y else 1080
    pt=cv2.perspectiveTransform(np.float32([[[700,y1],[700,y0]]]),np.linalg.inv(M))[0]
    rev.append((k,int(y1),int(y0),int(pt[0,1]),int(pt[1,1])))
print('fade (k, y75, y12, placa75, placa12)'); print(rev)
cv2.imwrite('fr/m.jpg',cv2.resize(R,None,fx=.6,fy=.6,interpolation=3)); a=cv2.resize(A,(312,900),interpolation=3); cv2.imwrite('fr/n.jpg',np.hstack([a,cv2.resize(np.vstack([P[:560],Q[280:640]]),(1600,900),interpolation=3)])); 
