from pt import *
import pickle
def fromH(d): return {k:v for k,v in d.items()}
A,B,DB,DA=[pickle.load(open(f,'rb')) for f in ('insA.pkl','insB.pkl','dasB.pkl','dasA.pkl')]
q=np.float32([[[0,0],[1920,0],[1920,1080],[0,1080]]]); P4=lambda H:cv2.perspectiveTransform(q,H)[0].ravel(); Hm=lambda v:cv2.getPerspectiveTransform(q[0],np.float32(v).reshape(4,2))
# --- Inspiration
C=Clip(1766,1856)
T=lambda x,y:np.array([[1,0,x],[0,1,y],[0,0,1.]])
A={k:A[k] for k in A if 1776<=k<1798}
for k,y in ((1769,508),(1770,404),(1771,335),(1772,280),(1773,235),(1774,203),(1775,175)): A[k]=T(5,y)
A={k:A[k] for k in range(1769,1798)}
B={k:B[k] for k in range(1795,1855)}; 
for k in (1855,1856,1857): B[k]=Hm(P4(B[1854])+(k-1854)*(P4(B[1854])-P4(B[1853])))
off=(40,460); size=(2000,1620)
PA,_=compose(C,A,[(1797,1e-7),(1796,1),(1792,1e-2),(1788,1e-4),(1784,1e-6)],lambda k:mask(k,extra=[(780,250,1350,860)] if k<1797 else [(0,0,1920,200),(0,320,1920,1080)]),off,size,er=3)
ft=PA[460+890:460+932,40+520:40+1660].copy(); PA[460+292:460+1100,40+310:40+1878]=254; PA[460+890:460+932,40+520:40+1660]=ft; PA[460+1085:,48:350]=PA[460+1000,330]; PA[460+1070:,350:1960]=254
D=C[1770]; PA[460-404:460,40:1960]=D[8:412]; PA[:56]=D[8:10].mean((0,1)); PA[:460,:40]=PA[:460,41:42]; PA[:460,1960:]=PA[:460,1958:1959]
cv2.imwrite(V+'public/media/plates/insA.jpg',PA,[1,93]); save('insA',A,off,size)
off=(140,110); size=(2200,1300)
PB,w=compose(C,B,[(1840,1),(1824,.01),(1806,1e-3),(1800,1e-4),(1797,1e-6),(1850,1e-8)],lambda k:mask(k),off,size,er=3); cv2.imwrite(V+'public/media/plates/insB.jpg',PB,[1,93])
P0=PB.copy(); P0[110+262:110+872,140+225:140+1900]=(254,254,254); cv2.imwrite(V+'public/media/plates/insB0.jpg',P0,[1,93]); save('insB',B,off,size)
# lupa
g=C[1786]; m=MT.get(0); cv2.imwrite('fr/lupa.jpg',g[430:830,900:1400]); 
# --- Dashboard
C2=Clip(800,870)
DB={k:DB[k] for k in range(844,870)}
W0=np.float32([[270,118],[1706,50],[1716,944],[238,910]])
kk=[869,870,872,874,876,877]; c869=cv2.perspectiveTransform(W0[None],DB[869])[0].ravel()
cc=np.array([c869,[467,91,1565,-60,1573,731,442,748],[624,91,1404,-80,1412,558,599,648],[776,-60,1194,-200,1194,400,760,553],[863,-400,999,-400,999,392,863,165],[880,-600,980,-600,980,180,880,-60]])
for k in range(870,878): DB[k]=cv2.getPerspectiveTransform(W0,np.float32([np.interp(k,kk,cc[:,j]) for j in range(8)]).reshape(4,2))
off=(0,0); size=(1920,1080); F,_=compose(C2,DB,[(862,1),(864,.3)],lambda k:mask(k),off,size,er=3); F=np.where((cv2.dilate((_<1e-14).astype(np.uint8),np.ones((9,9)))>0)[...,None],np.uint8([192,113,126]),F).astype(np.uint8); cv2.imwrite(V+'public/media/plates/dasB.jpg',F,[1,94]); save('dasB',DB,off,size)
POS=pickle.load(open('daPos.pkl','rb')); A22=DA[822]
for k in range(801,823): DA[k]=POS[k]@A22
ks=[k for k in sorted(DA) if 801<=k<=846]; VV=np.array([P4(DA[k]) for k in ks]); DA={k:Hm([np.interp(k,ks,VV[:,j]) for j in range(8)]) for k in range(801,847)}
base=np.zeros((1700,2480,3),np.uint8); base[:]=(253,253,253); base[:300]=(180,105,118); cv2.fillPoly(base,[np.int32([[1700,0],[2480,0],[2480,852],[1700,585]])],(180,105,118)); cv2.fillPoly(base,[np.int32([[1700,555],[2480,822],[2480,852],[1700,585]])],(205,122,139)); base[:1450,:200]=(180,105,118); cv2.fillPoly(base,[np.int32([[88,1430],[130,1430],[90,1700],[45,1700]])],(208,122,140)); base[1440:,:45]=(180,105,118)
off=(80,260); size=(2480,1700); 
_o=(80,260); A_=np.array([[1,0,80],[0,1,260],[0,0,1.]])
R0,w0=compose(C2,DA,[(840,1),(842,.01),(837,1e-3),(834,1e-4),(828,1e-5),(822,1e-6)],lambda k:mask(k),_o,(2080,1700),er=3); R0=cv2.cvtColor(R0,cv2.COLOR_BGR2GRAY)
m0=np.zeros(R0.shape,np.uint8); m0[215:480,235:745]=255; m0[w0<1e-9]=0; m0=cv2.erode(m0,np.ones((7,7)))
def fixa(k):
    W=cv2.cvtColor(cv2.warpPerspective(C2[k],A_@np.linalg.inv(DA[k]),(2080,1700)),cv2.COLOR_BGR2GRAY)
    b=None
    for dy in (-20,-8,8,20):
        try: cc,M=cv2.findTransformECC(R0,W,np.float32([[1,0,0],[0,1,dy]]),cv2.MOTION_AFFINE,(3,80,1e-6),m0,7)
        except cv2.error: continue
        if b is None or cc>b[0]: b=(cc,M)
    print('fix',k,b); return np.linalg.inv(A_)@np.vstack([b[1].astype(float),[0,0,1]])@A_
FX={k:fixa(k) for k in (813,816,819)}
old=dict(DA)
for k in range(801,822):
    kk=sorted(FX)+[822]; X=np.array([FX[q].ravel() if q in FX else np.eye(3).ravel() for q in kk]); F_=np.array([np.interp(k,kk,X[:,j]) for j in range(9)]).reshape(3,3); DA[k]=old[k]@F_
E,_=compose(C2,DA,[(840,1),(842,.01),(837,1e-3),(834,1e-4),(828,1e-5),(822,1e-6),(813,1e-8),(806,1e-10)],lambda k:mask(k),off,size,er=3); E=np.where((cv2.dilate((_<1e-14).astype(np.uint8),np.ones((9,9)))>0)[...,None],base,E).astype(np.uint8); 

# topo da borda redesenhado por cima das emendas (reta medida na placa)
top=E.copy(); s_=.357; cv2.fillPoly(top,[np.int32([[100,0],[900,0],[900,330],[640,270],[229,126],[215,330],[100,330]])],(180,105,118),16)
cv2.fillPoly(top,[np.int32([[186,340],[196,110],[205,96],[222,95],[900,95+int(678*s_)],[900,124+int(671*s_)],[229,126],[214,340]])],(207,122,140),16)
cv2.fillPoly(top,[np.int32([[230,127],[800,127+int(570*s_)],[800,137+int(570*s_)],[252,150],[238,240],[218,240]])],(253,250,250),16); top=cv2.GaussianBlur(top,(0,0),2.2)
al=np.zeros(E.shape[:2],np.float32); cv2.fillPoly(al,[np.int32([[100,0],[640,0],[640,276],[260,142],[232,232],[100,232]])],1.); al=cv2.GaussianBlur(al,(0,0),3)[...,None]; E=(E*(1-al)+top*al).astype(np.uint8)
E[1300:1350,955:1270]=254; E[1315:1375,1300:1600]=254; cv2.imwrite(V+'public/media/plates/dasA.jpg',E,[1,94]); save('dasA',DA,off,size)
print('fundo',C2[803][100,1000][::-1],C2[862][1000,300][::-1],C2[862][1040,1500][::-1], C2[830][60,1700][::-1])
cv2.imwrite('fr/m.jpg',np.vstack([np.hstack([cv2.resize(PA,(1000,810)),cv2.resize(PB,(1000,810))]),np.hstack([cv2.resize(F,(1000,810)),cv2.resize(E,(1000,810))])]))
