import pl1,pickle,json
from pl1 import *
D=.255; P=pickle.load(open('pill2.pkl','rb')); big=None
def face(p,k,n=256):
    R=Ro.from_rotvec(p[3:]).as_matrix(); z=R[:,2]; sg=1 if z[2]>0 else -1; q=p[2]/(n/2); o=np.array(p[:2])+z[:2]*sg*D/2*p[2]
    M=np.array([[R[0,0]*sg*q,R[0,1]*q,0],[R[1,0]*sg*q,R[1,1]*q,0]]); M[:,2]=o-M[:,:2]@np.array([(n-1)/2]*2); return M,sg,o,z
def ext(p,k,n=256): M,*_=face(p,k,n); return cv2.warpAffine(C[k],M.astype(np.float32),(n,n),flags=cv2.INTER_CUBIC|cv2.WARP_INVERSE_MAP,borderValue=(237,241,243))
tex=ext(P[544],544,512); g=tex.max(2).astype(float); al=np.clip((120-g)/80,0,1); yy,xx=np.mgrid[0:512,0:512]; al[np.hypot(xx-256,yy-256)>225]=0
cv2.imwrite(V+'public/media/scentless.png',np.dstack([np.full((512,512,3),14,np.uint8),(al*255).astype(np.uint8)])); L=cv2.GaussianBlur(cv2.resize(al.astype(np.float32),(256,256),interpolation=cv2.INTER_AREA),(0,0),2.5)
yy,xx=np.mgrid[0:256,0:256]; rr=np.hypot(xx-127.5,yy-127.5); out={}
for k in sorted(P):
    p=P[k]; M,sg,o,z=face(p,k)
    if abs(z[2])>.14:
        f=ext(p,k); d=np.clip((f.max(2).astype(np.float32)*-1+130)/80,0,1); d[rr>112]=0; d=cv2.GaussianBlur(d,(0,0),2.5); S=[]
        for a in range(0,360,4):
            w=cv2.warpAffine(L,cv2.getRotationMatrix2D((127.5,127.5),-a,1),(256,256)); S.append((np.corrcoef(w[rr<115],d[rr<115])[0,1],a))
        s,a=max(S); a=a if a<180 else a-360
        if s>(.27 if 559<=k<=562 else .35): q=p.copy(); q[3:]=(Ro.from_rotvec(p[3:])*Ro.from_rotvec([0,0,np.radians(a)*sg])).as_rotvec(); p=q
        print(k,round(s,2),a,end=' | ')
    P[k]=p
# espalha giro nos quadros de perfil e grava
rows=[]
for k in sorted(P):
    p=P[k]; M,sg,o,z=face(p,k); f=ext(p,k); ok=(rr<118)&(f.max(2)>135)&(f[...,0]>150)&(cv2.erode((f.max(2)>125).astype(np.uint8),np.ones((9,9)))>0)
    def grad(img,ok,nb):
        best=None
        for ph in range(0,180,15):
            c,s=np.cos(np.radians(ph)),np.sin(np.radians(ph)); u=((xx-127.5)*c+(yy-127.5)*s)/128; b=np.clip(((u+1)/2*nb).astype(int),0,nb-1); cols=[];e=0;cnt=0
            for j in range(nb):
                m=ok&(b==j); cols.append(np.median(img[m],0) if m.sum()>25 else None)
                if cols[-1] is not None: e+=np.abs(img[m]-cols[-1]).sum(); cnt+=m.sum()
            if cnt and (best is None or e/cnt<best[0]): best=(e/cnt,ph,cols)
        if best is None: return None
        cs=best[2]; idx=[i for i,c in enumerate(cs) if c is not None]; cs=[cs[min(idx,key=lambda i:abs(i-j))] for j in range(nb)]; return [best[1],[[int(v) for v in c[::-1]] for c in cs]]
    F=grad(f,ok,8) if ok.sum()>1500 and abs(z[2])>.12 else None
    # lateral: máscara na tela
    H_=np.zeros((1080,1920),np.uint8); full=np.zeros_like(H_); 
    for d in np.linspace(-D/2,D/2,9):
        A=M.copy(); A[:,2]+=z[:2]*(d-sg*D/2)*p[2]; el=cv2.warpAffine((rr<126).astype(np.uint8),A.astype(np.float32),(1920,1080)); full|=el
        if abs(d-sg*D/2)<1e-6: H_=el
    side=cv2.erode(full,np.ones((7,7),np.uint8))&~cv2.dilate(H_,np.ones((7,7),np.uint8)); ys,xs=np.where(side>0); sd=None
    keep=ys<968; ys,xs=ys[keep],xs[keep]
    if len(xs)>150:
        px=C[k][ys,xs]; kk=px[:,0]>px[:,2]+30; ys,xs,px=ys[kk],xs[kk],px[kk]; a=np.array([M[0,0],M[1,0]]);b=np.array([M[0,1],M[1,1]]); lv=(a if np.hypot(*a)>np.hypot(*b) else b)
        T_=np.c_[xs-p[0],ys-p[1]]; ev,vec=np.linalg.eigh(np.cov(T_.T)); v=vec[:,-1]; v=v if v[0]>0 else -v; u=(T_@v)/p[2]; bins=np.clip(((u+1)/2*6).astype(int),0,5); cs=[np.median(px[bins==j],0) if (bins==j).sum()>12 else None for j in range(6)]; idx=[i for i,c in enumerate(cs) if c is not None]
        if idx: cs=[cs[min(idx,key=lambda i:abs(i-j))] for j in range(6)]; sd=[np.round(v,3).tolist(),[[int(q) for q in c[::-1]] for c in cs]]
    ax=M[:,0]*128;ay=M[:,1]*128
    rows.append([k,F,sd,p.copy()])
ks=[r[0] for r in rows]; R=Ro.from_rotvec([r[3][3:] for r in rows]); J=dict(k0=ks[0],p=[],m=[],f=[],s=[])
for i,r in enumerate(rows):
    F=r[1] or min((x for x in rows if x[1]),key=lambda x:abs(x[0]-r[0]))[1]; S_=r[2] or min((x for x in rows if x[2]),key=lambda x:abs(x[0]-r[0]))[2]
    J['p'].append(np.round(r[3][:3],1).tolist()); J['m'].append(np.round(R[i].as_matrix().ravel(),4).tolist()); J['f'].append(F); J['s'].append(S_)
json.dump(J,open(V+'src/track/pill.json','w'),separators=(',',':')); print(); print(J['f'][20],J['s'][20])
print('passo (graus)',[round(float((R[i+1]*R[i].inv()).magnitude()*57.3)) for i in range(len(ks)-1)])
