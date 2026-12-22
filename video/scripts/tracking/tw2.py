from sf import *
import pickle,json
C=Clip(2888,2992); cap=[(300,960,1620,1075)]
Z=pickle.load(open('tw.pkl','rb'))
G=sift_track(C,2955,range(2960,2990),lambda k:mask(k,extra=cap+[(0,425,1920,1080)]),minin=12,smooth=0,verbose=0)
p=np.float32([[[200,50],[1700,50],[1700,420],[200,420]]])
ks=[k for k in G if G[k] is not None]; 
for k in ks:
    A,_=cv2.estimateAffinePartial2D(p[0],cv2.perspectiveTransform(p,G[k])[0]); Z[k]=np.vstack([A,[0,0,1]])
s=lambda k:Z[k][0,0]
print({k:[round(float(v),3) for v in (Z[k][0,0],Z[k][0,2],Z[k][1,2])] for k in range(2960,2990,3)})
W=1920;Hh=1080;m=60
T=np.array([[1,0,m],[0,1,m],[0,0,1.]])
def med(fr): return np.median([cv2.warpPerspective(C[k],T@np.linalg.inv(Z[k]),(W+2*m,Hh+2*m),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE) for k in fr],0).astype(np.uint8)
A=med([2940,2942,2944,2946,2948,2950,2952,2954,2962]); A[m+800:]=(254,254,254); B=med([2978,2980,2982,2984,2986,2988,2989]); B[m+800:]=(254,254,254)
P=V+'public/media/plates/'; cv2.imwrite(P+'twA.jpg',A,[1,94]); cv2.imwrite(P+'twB.jpg',B,[1,94])
D=med([2908,2910,2912,2913,2914]) ; cv2.imwrite(P+'tw_post.jpg',D[m+560:m+625,m+280:m+720],[1,95]); E=med([2902,2903,2904,2905,2906]); cv2.imwrite(P+'tw_274.jpg',E[m+300:m+385,m+480:m+700],[1,95])
# anima: zoom puro suavizado
H=[]; last=None
for k in range(2893,2992):
    M=Z.get(k); 
    if M is not None: last=(k,M)
    H.append(None if M is None else [M[0,0],0,M[0,2],0,M[0,0],M[1,2],0,0,1])
ref=[(Z[k][0,2]/(1-s(k)),Z[k][1,2]/(1-s(k))) for k in range(2896,2945)]; fx,fy=np.median(ref,0); print('fixo',fx,fy)
kk=[k for k in range(2896,2970) if k in Z]; ss=np.array([s(k) for k in kk]); 
S=[]
for k in range(2890,2996):
    if k<2896: v=np.interp(k,[2890,2893,2896],[.68,.79,s(2896)])
    elif k<=2966: v=np.median([s(j) for j in range(k-1,k+2) if j in Z])
    else: v=S[2966-2890]+(S[2966-2890]-S[2946-2890])/20*(k-2966)
    S.append(float(v))
json.dump(dict(t0=2890/30,fps=30,margin=m,w=W+2*m,h=Hh+2*m,H=[[round(v,5),0,round(fx*(1-v)-m*v,2),0,round(v,5),round(fy*(1-v)-m*v,2),0,0,1] for v in S]),open(V+'src/track/tweet.json','w'),separators=(',',':'))
def ln(k): return cv2.resize(C[k],(640,360),interpolation=cv2.INTER_AREA)
f=[2889,2890,2891,2892,2893,2894,2895,2963,2964,2965,2966,2967]; cv2.imwrite('fr/t.jpg',np.vstack([np.hstack([ln(k) for k in f[i:i+4]]) for i in (0,4,8)])); cv2.imwrite('fr/s.jpg',cv2.resize(np.hstack([A,B]),None,fx=.5,fy=.5,interpolation=cv2.INTER_AREA))
# placa com topo estendido e trajetória medida
mt=430; T2=np.array([[1,0,m],[0,1,mt],[0,0,1.]])
Z[2894]=np.array([[.781,0,267],[0,.781,250],[0,0,1.]]); Z[2895]=np.array([[.825,0,208],[0,.825,190],[0,0,1.]])
X=np.full((Hh+mt+m,W+2*m,3),254,np.uint8)
for k,y0,y1 in ((2894,-300,-170),(2896,-170,-100),(2899,-100,-40),(2904,-40,14)):
    w=cv2.warpPerspective(C[k],T2@np.linalg.inv(Z[k]),(W+2*m,Hh+mt+m),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE); X[mt+y0:mt+y1]=w[mt+y0:mt+y1]
X[:mt-300]=X[mt-300]
XA=X.copy(); XA[mt+14:]=A[m+14:]; XB=X.copy(); XB[mt+14:]=B[m+14:]
cv2.imwrite(P+'twA.jpg',XA,[1,94]); cv2.imwrite(P+'twB.jpg',XB,[1,94])
H=[]
for k in range(2894,2996):
    n=[j for j in range(k-2,k+3) if j in Z and j<2985]
    if k<2902: M=Z[k]
    elif k<=2966: M=np.mean([Z[j] for j in n],0)
    else: d=(k-2966)/20; M=Hm+(Hm-Hn)*d
    if k==2946: Hn=M
    if k==2966: Hm=M
    s_=M[0,0]; H.append([round(float(v),5) for v in (s_,0,M[0,2]-m*s_,0,s_,M[1,2]-mt*s_,0,0,1)])
json.dump(dict(t0=2894/30,fps=30,margin=m,w=W+2*m,h=Hh+mt+m,H=H),open(V+'src/track/tweet.json','w'),separators=(',',':'))
