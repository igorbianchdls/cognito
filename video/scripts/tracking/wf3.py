from pt import *
import pickle,glob
from scipy.signal import savgol_filter
F1,F2=pickle.load(open('wfF.pkl','rb')); G,H=pickle.load(open('wfT.pkl','rb'))
# --- fluxograma (ref 1926)
F={}
J=np.array([[.9828,0,-58.3],[0,.9828,-614.8],[0,0,1.]]); F1=pickle.load(open('wfA.pkl','rb'))
for k in range(1878,1912):
    s=np.interp(k,[1896,1902,1905,1908,1911],[.62,.644,.66,.679,.735]); x=np.interp(k,[1896,1908,1911],[975,972,970]); y=np.interp(k,[1896,1902,1908,1911],[649,649,644,624]); F[k]=np.array([[s,0,x-s*983],[0,s,y-s*578],[0,0,1.]])
for k in range(1912,1942): F[k]=F1[k]
for k in range(1942,2092): F[k]=F2[k]@J
for k in range(2089,2101): F[k]=np.array([[1,0,0],[0,1,np.interp(k,[2088,2090,2094,2100],[0,-125,-439,-1000])],[0,0,1.]])@F2[2088]@J
q=np.float32([[[0,0],[1920,0],[1920,1080],[0,1080]]]); VV=np.array([cv2.perspectiveTransform(q,F[k])[0].ravel() for k in range(1878,2101)])
SV=savgol_filter(VV,5,2,axis=0); F={k:cv2.getPerspectiveTransform(q[0],np.float32(SV[i]).reshape(4,2)) for i,k in enumerate(range(1878,2101))}
off=(140,60); size=(2240,1780)
C=Clip(1916,1972)
def m(k):
    a=mask(k); a[:14]=0
    return a
P,w=compose(C,F,[(1968,1),(1967,.5),(1966,.1),(1964,1e-2),(1928,1e-5),(1927,1e-6),(1922,1e-9)],m,off,size,fill=(240,250,255))

cream=np.median(P[1000:1015,300:480].reshape(-1,3),0); print('creme',cream[::-1], 'k1896',Clip(1896,1896)[1896][850,300][::-1], 'mt',[k for k in MT if 1862<k<1945][:1],[k for k in MT if 1862<k<1945][-1:])
P[:,:250]=cream; P[1640:]=cream; P[:592,:480]=cream; P[:592,1760:]=cream; P[60:466,740:1200]=cream; P[1010:1640,1720:]=cream
cv2.imwrite(V+'public/media/plates/wfP.jpg',P,[1,94]); cv2.imwrite('wfP.png',P); save('wfF',F,off,size)
wb=lambda p,k:(cv2.perspectiveTransform(np.float32([p]),np.linalg.inv(F[k]))[0]+np.float32(off)).round(1).tolist()
print('janela',wb([[165,132],[1748,970]],2044),'painel',wb([[180,171],[1734,951]],2044),'coluna',wb([[1164,184],[1721,944]],2044))
print('codigo linhas',wb([[330,387],[330,845],[312,332],[1448,892],[490,387]],1964))
# --- cards
O={}
for f in ('wfc_1998','wfc_2043','wfc_2087','wfc_2132'):
    for (n,k),v in pickle.load(open(f+'.pkl','rb')).items():
        if n in 'AB' : O[(n,k)]=v
for f in ('wfc_2016','wfc_2055','wfc_2094','wfc_2133'):
    for q_,v in pickle.load(open(f+'.pkl','rb')).items(): O[q_]=v
R={'A':(2034,(1182,204,1430,684)),'B':(2034,(1452,204,1700,684)),'C':(2163,(485,292,710,726)),'D':(2163,(742,295,967,728))}; S={}
for n,(k,b) in R.items():
    c=np.array([(b[0]+b[2])/2,(b[1]+b[3])/2,1.])
    for kk in range(1998,2176):
        if (n,kk) in O:
            M=O[(n,kk)][0]; p=M@c; S[(n,kk)]=[p[0],p[1],np.hypot(M[0,0],M[1,0]),np.degrees(np.arctan2(M[1,0],M[0,0])),O[(n,kk)][1]]

from scipy.interpolate import PchipInterpolator as PC
sp={}
for n,(k,b) in R.items():
    f=Clip(k,k)[k][b[1]:b[3],b[0]:b[2]]; cv2.imwrite(V+f'public/media/wf_{n}.jpg',f,[1,95]); sp[n]=[b[2]-b[0],b[3]-b[1]]
pose={}
ks=np.arange(1998,2184)
def fill(d):
    q=sorted(d); X=np.array([d[k][:4] for k in q],float); return {int(k):[float(PC(q,X[:,j])(np.clip(k,q[0],q[-1]))) for j in range(4)] for k in ks}
S={q_:v for q_,v in S.items() if q_[1] not in (1998,2043,2087,2132,2016,2055,2094,2133) or q_[1] in (2043,2055)}
A={k:S[('A',k)] for k in ks if ('A',k) in S and S[('A',k)][4]>=9 and not 2134<=k<=2141 and k<2171}
A[1998]=[1305,1080,1,0]; A[2001]=[1305,930,1,0]; A[2136]=[666,506,.87,7]; A[2139]=[585,540,.84,2]; A[2180]=[-900,-700,2.3,0]; pose['A']=fill(A)
B={k:S[('B',k)] for k in ks if ('B',k) in S and k<2176}; B[1998]=[1575,1250,1,0]; B[2003]=[1575,1120,1,0]; B[2179]=[-55,-367,2.3,0]; B[2184]=[-400,-700,2.6,0]; pose['B']=fill(B)
a,b=pose['A'],pose['B']
c={k:S[('C',k)] for k in ks if ('C',k) in S and (2066<=k<=2080 or 2135<=k<=2170)}; d={k:S[('D',k)] for k in ks if ('D',k) in S and (2072<=k<=2080 or 2144<=k)}
# atraso de entrada da segunda fileira
for k in range(1998,2060): c[k]=[a[k][0],a[k][1]+494*a[k][2]/1.01+np.interp(k,[2004,2010,2016,2022,2028],[420,260,96,17,0]),a[k][2]*1.09,0]; d[k]=[b[k][0]-3,b[k][1]+497*b[k][2]/1.01+np.interp(k,[2010,2016,2022,2028,2034],[420,260,66,15,0]),b[k][2]*1.095,0]
for k in range(2087,2132):
    r=np.radians(b[k][3]); c[k]=[b[k][0]+16,b[k][1]+2,b[k][2]*1.1,b[k][3]+7]; d[k]=[b[k][0]+3,b[k][1]+14,b[k][2]*1.1,b[k][3]+3]
c[2133]=[1230,337,.98,4]; c[2134]=[1190,356,.94,2]; d[2134]=[1268,330,1.0,3]; d[2137]=[1190,440,.95,2]; d[2140]=[1080,500,.92,1]
c[2181]=[-1500,-500,2.3,0]; d[2181]=[-700,-300,2.3,0]
pose['C'],pose['D']=fill(c),fill(d)
json.dump(dict(k0=1998,size=sp,pose={n:[[round(v,3) for v in pose[n][int(k)]] for k in ks] for n in pose}),open(V+'src/track/wfcards.json','w'),separators=(',',':'))
# --- tela do TikTok (ref 2154)
T={k:G[k] for k in range(2112,2165) if k in G}
for k in range(2112,2165): T.setdefault(k,G[min(G,key=lambda q:abs(q-k))])
for k in range(2165,2170): T[k]=H[k]@np.linalg.inv(H[2164])@G[2164]
for k,d_ in ((2111,55),(2110,120),(2109,185),(2108,250),(2107,310),(2106,365),(2105,430),(2104,500),(2103,570),(2102,640),(2101,700),(2100,760)): T[k]=np.array([[1,0,0],[0,1,d_],[0,0,1.]])@T[2112]
save('wfT',T,(0,0),(1920,1080))
f=Clip(2154,2154)[2154].copy(); f[355:775,375:1330]=np.median(f[780:860,500:1300].reshape(-1,3),0); f[868:955,1420:1772]=f[840:860,1420:1772].mean((0,1)); 
c0=capbox(2154); f[c0[1]:c0[3],c0[0]:c0[2]]=f[c0[1]:c0[3],c0[0]-8:c0[0]-2].mean(1,keepdims=True); cv2.imwrite(V+'public/media/plates/wfT.jpg',f,[1,94])
cv2.imwrite('fr/n.jpg',f)
pickle.dump((F,S),open('wfFS.pkl','wb'))
cv2.imwrite('fr/m.jpg',cv2.resize(P,None,fx=.8,fy=.8,interpolation=3))
