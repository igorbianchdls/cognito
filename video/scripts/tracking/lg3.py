from pt import *
import pickle,os
G,f=pickle.load(open('tile2.pkl','rb')); C=Clip(236,440); V2=V+'public/media/'
from importlib import util
q=np.float32([[0,0],[500,0],[500,500],[0,500]]); S=np.diag([500/1200,500/1200,1.])
GG={k:G[k]@S for k in G}
P,w=compose(C,GG,[(256,1),(258,1e-2),(260,1e-4),(261,1e-6),(262,1e-8)],lambda k:mask(k,extra=[(500,960,1420,1075)]),(0,0),(1200,1200),er=3); print('vazio',(w<1e-15).sum())
cv2.imwrite(V2+'logo_tile.jpg',P,[1,93])
F=C[318]; print(F.shape); h=(1209-708+1); 
x0,y0=707,288; c=cv2.resize(F[y0:y0+504,x0:x0+504],(504,504)); cv2.imwrite(V2+'logo_icon.jpg',c,[1,95])
def dec(H):
    K=np.diag([f,f,1.]); K[0,2]=960;K[1,2]=540; A=np.linalg.inv(K)@H@np.array([[1,0,250],[0,1,250],[0,0,1.]]); s=(np.linalg.norm(A[:,0])+np.linalg.norm(A[:,1]))/2; A/=s
    if A[2,2]<0: A=-A
    n=np.cross(A[:,0],A[:,1]); M=np.column_stack([K@A[:,0],K@A[:,1],K@n,K@A[:,2]]); return M/M[2,3]
tile=[np.round(dec(G[k]),7).ravel().tolist() for k in range(237,264)]
def circ(k,x,y,r):
    g=cv2.GaussianBlur(cv2.cvtColor(C[k],cv2.COLOR_BGR2GRAY),(0,0),1).astype(float); th=np.linspace(0,2*np.pi,120,endpoint=False); b=None
    for rr in np.arange(r*.93,r*1.07,1.):
        for dx in range(-8,9,2):
            for dy in range(-8,9,2):
                X=x+dx+rr*np.cos(th); Y=y+dy+rr*np.sin(th); ok=(X>1)&(X<1918)&(Y>1)&(Y<960)
                if ok.sum()<60: continue
                xi,yi=X[ok].astype(int),Y[ok].astype(int); v=g[yi,xi].mean()-.5*g[np.clip(y+dy+(rr+5)*np.sin(th[ok]),0,1079).astype(int),np.clip(x+dx+(rr+5)*np.cos(th[ok]),0,1919).astype(int)].mean()-.5*g[np.clip(y+dy+(rr-6)*np.sin(th[ok]),0,1079).astype(int),np.clip(x+dx+(rr-6)*np.cos(th[ok]),0,1919).astype(int)].mean()
                if b is None or v>b[0]: b=(v,x+dx,y+dy,rr)
    return b
out={}
for k in (268,270,273,276,280,285,290,297,305,315,325,335,340):
    s=np.interp(k,[266,268,270,272,276,285,291,300,315,336],[1.17,1.14,1.115,1.096,1.074,1.033,1.018,1.008,1,.985]); L=circ(k,960-449*s,540-179*s,75*s); R=circ(k,960+300*s,540+352*s,75*s); 
    out[k]=(round((960-L[1])/449,3),round((R[1]-960)/300,3),round((R[2]-540)/352,3),round(L[3]/75,3),round(R[3]/75,3)); print(k,out[k])
B=dict(dedoles=(361,185),gruns=(660,185),mars=(1260,185),synchro=(1560,185),bauheimat=(211,360),parlor=(511,361),gains=(1410,362),bellissima=(1709,362),anaconda=(62,537),scratch=(361,538),sofia=(1561,538),mandoR=(1860,538),helper=(210,714),mando=(510,716),dicks=(1408,716),stxnd=(1710,715),audien=(661,892),legends=(1260,892),saalt=(1561,892),top=(810,9),lume=(1110,9),light=(810,1069),elevate=(1110,1069))
os.makedirs(V2+'logos',exist_ok=True); k=334; s=out[335][1]; tiles=[]
for n,(x,y) in B.items():
    X,Y=960+(x-960)*s,540+(y-540)*s
    if 80<Y<960: 
        b=circ(k,X,Y,75*s); X,Y=b[1],b[2]
    r=75*s+2; m=cv2.warpAffine(C[k],np.float32([[180/(2*r),0,-(X-r)*180/(2*r)],[0,180/(2*r),-(Y-r)*180/(2*r)]]),(180,180),flags=2,borderMode=cv2.BORDER_REPLICATE); cv2.imwrite(V2+f'logos/{n}.jpg',m,[1,93]); tiles.append(m)
b=circ(270,461,341,83); print('vazia',b); X,Y,r=b[1],b[2],b[3]+2; m=cv2.warpAffine(C[270],np.float32([[180/(2*r),0,-(X-r)*180/(2*r)],[0,180/(2*r),-(Y-r)*180/(2*r)]]),(180,180),flags=2); cv2.imwrite(V2+'logos/vazia.jpg',m,[1,93]); tiles.append(m)
for n,x in (('Gruns',398),('Lume',960),('Legends',1521)):
    b=circ(435,x,538,172); print(n,b); X,Y,r=b[1],b[2],b[3]+4; m=cv2.warpAffine(C[435],np.float32([[360/(2*r),0,-(X-r)*360/(2*r)],[0,360/(2*r),-(Y-r)*360/(2*r)]]),(360,360),flags=2); cv2.imwrite(V2+f'logos/{n}G.jpg',m,[1,94]); tiles.append(cv2.resize(m,(180,180)))
while len(tiles)%9: tiles.append(np.zeros((180,180,3),np.uint8))
cv2.imwrite('fr/o.jpg',np.vstack([np.hstack(tiles[i:i+9]) for i in range(0,len(tiles),9)])); cv2.imwrite('fr/m.jpg',cv2.resize(P,(700,700)))
json.dump(dict(tile=dict(k0=237,v=tile)),open(V+'src/track/logos.json','w'),separators=(',',':'))
