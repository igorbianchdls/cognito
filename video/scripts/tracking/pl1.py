from pt import *
import pickle,sys
from scipy.optimize import minimize
from scipy.spatial.transform import Rotation as Ro
C=Clip(520,568); S=.2; W_,H_=384,216
def im(k): return cv2.resize(C[k],(W_,H_),interpolation=cv2.INTER_AREA).astype(np.float32)
BG=np.float32([236,240,242])
D=.2
N=128; g=(np.mgrid[0:N,0:N].astype(np.float32)-(N-1)/2)/(N/2-2); rr=np.hypot(g[0],g[1]); disc=np.clip((1-rr)*N/2,0,1)
def tex0(): 
    t=np.zeros((N,N,3),np.float32); t[:]=(205,125,140); return t
def affine(c,s,U,V): # textura N -> tela S
    k=s/(N/2-2)*S; o=np.array(c)*S; A=np.array([[U[0]*k,V[0]*k,0],[U[1]*k,V[1]*k,0]],np.float32); A[:,2]=o-A[:,:2]@np.array([(N-1)/2]*2); return A
def render(p,T):
    cx,cy,s,a,b,c=p; R=Ro.from_rotvec([a,b,c]).as_matrix(); n=R[:,2]; sg=1 if n[2]>0 else -1
    out=np.empty((H_,W_,3),np.float32); out[:]=BG; side=np.float32([165,62,80]); 
    X,Y=R[:2,0],R[:2,1]
    for j in range(5):
        z=sg*(-D/2+D*j/5); A=affine((cx+n[0]*z*s,cy+n[1]*z*s),s,X,Y); m=cv2.warpAffine(disc,A,(W_,H_))[...,None]; out=out*(1-m)+side*m
    z=sg*D/2; A=affine((cx+n[0]*z*s,cy+n[1]*z*s),s,X*sg,Y); m=cv2.warpAffine(disc,A,(W_,H_))[...,None]; t=cv2.warpAffine(T,A,(W_,H_),borderMode=cv2.BORDER_REPLICATE); return out*(1-m)+t*m
def loss(p,I,T,w): return float((np.abs(render(p,T)-I)*w).mean())
def fit(p0,k,T,its=260,scale=(8,8,8,.12,.12,.12)):
    I=im(k); w=np.ones((H_,W_,1),np.float32); w[int(965*S):]=0
    f=lambda q:loss(p0+q*np.array(scale),I,T,w); s0=np.vstack([np.zeros(6),np.eye(6)]); r=minimize(f,np.zeros(6),method='Nelder-Mead',options=dict(maxfev=its,initial_simplex=s0,xatol=.02,fatol=.002)); return p0+r.x*np.array(scale),r.fun
def view(p):  # normal/eixos coerentes
    return p
if __name__=='__main__':
    # pose inicial no 544: eixo do texto a -28 graus; normal (0,.6,.8)
    T=tex0(); n=np.array([.05,.55,.83]); n/=np.linalg.norm(n); th=np.radians(-28); x=np.array([np.cos(th),np.sin(th),0]); x-=n*(x@n); x/=np.linalg.norm(x); y=np.cross(n,x); R=np.column_stack([x,y,n]); print('det',np.linalg.det(R))
    p=np.array([885,462,262,*Ro.from_matrix(R).as_rotvec()]); p,e=fit(p,544,T,400); print(p,e)
    # textura extraída do 544
    def extract(p,k):
        R=Ro.from_rotvec(p[3:]).as_matrix(); n=R[:,2]; sg=1 if n[2]>0 else -1; q=p[2]/(256-6); o=np.array(p[:2])+n[:2]*sg*D/2*p[2]; M=np.array([[R[0,0]*sg*q,R[0,1]*q,0],[R[1,0]*sg*q,R[1,1]*q,0]]); M[:,2]=o-M[:,:2]@np.array([255.5,255.5]); return cv2.warpAffine(C[k],M.astype(np.float32),(512,512),flags=cv2.INTER_CUBIC|cv2.WARP_INVERSE_MAP)
    big=extract(p,544); T=cv2.resize(big,(N,N),interpolation=cv2.INTER_AREA).astype(np.float32)
    P={544:p}
    for rng in (range(545,568),range(543,522,-1)):
        a=b=P[544]; prev=None
        for k in rng:
            d=1 if k>544 else -1; q1=P[k-d]; q0=P.get(k-2*d,q1)
            R1,R0=Ro.from_rotvec(q1[3:]),Ro.from_rotvec(q0[3:]); step=R1*R0.inv(); best=None
            for m in (0,1.,1.7):
                R=Ro.from_rotvec(step.as_rotvec()*m)*R1; g_=np.concatenate([q1[:3]+(q1[:3]-q0[:3])*min(m,1),R.as_rotvec()]); r=fit(g_,k,T,130)
                if best is None or r[1]<best[1]: best=r
            best=fit(best[0],k,T,160,(3,3,3,.05,.05,.05)); P[k]=best[0]; print(k,np.round(best[0],2).tolist(),round(best[1],2),flush=True)
        pickle.dump(P,open('pill.pkl','wb'))
    cv2.imwrite('fr/m.jpg',big)
    cv2.imwrite('fr/o.jpg',np.vstack([np.hstack([np.vstack([im(k),render(P[k],T)]) for k in ks]) for ks in ([524,526,528,530,532,534],[535,536,537,538,540,542],[546,549,552,553,554,555],[556,558,560,562,564,566])]))
