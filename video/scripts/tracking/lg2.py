from pt import *
import pickle,os
G=pickle.load(open('tile.pkl','rb')); C=Clip(236,440); q=np.float32([[0,0],[500,0],[500,500],[0,500]])
hm=lambda c:cv2.getPerspectiveTransform(q,np.float32(c).reshape(4,2)).astype(float)
G[239]=hm([590,-20,1980,1290,900,2700,330,1180]); G[238]=hm([575,260,1750,1800,800,3000,310,1500]); G[237]=hm([620,640,1350,2200,300,3000,50,1560])
# estrutura 3D: K com foco f, centro (960,540); plano -250..250
T0=np.array([[1,0,250],[0,1,250],[0,0,1.]])
def dec(H,f):
    K=np.diag([f,f,1.]); K[0,2]=960;K[1,2]=540; A=np.linalg.inv(K)@H@T0; s=(np.linalg.norm(A[:,0])+np.linalg.norm(A[:,1]))/2; A/=s; 
    if A[2,2]<0: A=-A
    n=np.cross(A[:,0],A[:,1]); return K,A,n
def orth(f): 
    e=0
    for k in range(243,262): K,A,n=dec(G[k],f); e+=abs(A[:,0]@A[:,1])+abs(np.linalg.norm(A[:,0])-np.linalg.norm(A[:,1]))
    return e
fs=np.arange(400,5000,50); es=[orth(f) for f in fs]; f=fs[int(np.argmin(es))]; print('foco',f,min(es)/19)
r=60; th=np.linspace(0,np.pi/2,8); O=[]
for cx,cy,a in ((250-r,250-r,0),(-250+r,250-r,1),(-250+r,-250+r,2),(250-r,-250+r,3)): O+= [(cx+r*np.cos(t+a*np.pi/2),cy+r*np.sin(t+a*np.pi/2)) for t in th]
O=np.array(O)
def proj(K,A,n,d,P=O):
    X=K@(np.outer(A[:,0],P[:,0])+np.outer(A[:,1],P[:,1])+(A[:,2]+d*n)[:,None]); return (X[:2]/X[2]).T
def iou(k,d):
    F=C[k][::4,::4].astype(int); m=(F[...,2]>F[...,0]-12); m[240:]=0
    K,A,n=dec(G[k],f); pts=np.vstack([proj(K,A,n,0),proj(K,A,n,d)]); h=cv2.convexHull(np.float32(pts/4)); r_=np.zeros(m.shape,np.uint8); cv2.fillPoly(r_,[np.int32(h)],1); r_[240:]=0; r_=r_>0
    # legenda fora
    return (m&r_).sum()/(m|r_).sum()
for d in (-150,-120,-90,-60,-30,30,60,90,120,150): print(d,[round(iou(k,d),3) for k in (241,244,248,252,256,260,262)])
pickle.dump((G,f),open('tile2.pkl','wb'))
# escala de cada ícone plano e do grupo de bolhas
g=lambda k:cv2.cvtColor(C[k],cv2.COLOR_BGR2GRAY)
def width(k):
    F=C[k].astype(int); m=(F[...,2]>F[...,0]-5); row=np.where(m[500:560].mean(0)>.7)[0]; col=np.where(m[:,930:990].mean(1)>.7)[0]; col=col[col<950]; return row[0],row[-1],col[0],col[-1]
print({k:tuple(int(v) for v in width(k)) for k in (264,265,266,267,268,269,270,272,274,276,280,285,290,300,310,320,330,340)})
