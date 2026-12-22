from pt import *
import pickle,json,os
A,B=pickle.load(open('docs.pkl','rb')); S=pickle.load(open('S.pkl','rb')); Q=pickle.load(open('phone.pkl','rb')); C=Clip(644,802)
def quad(m):
    ys,xs=np.where(m); x,y,w,h=xs.min(),ys.min(),np.ptp(xs)+1,np.ptp(ys)+1; L=[];R=[];T=[];Bo=[]
    for yy in range(int(y+h*.2),int(y+h*.8),3): v=np.where(m[yy])[0]; L.append((yy,v[0]));R.append((yy,v[-1]+1))
    for xx in range(int(x+w*.25),int(x+w*.75),3): v=np.where(m[:,xx])[0]; T.append((xx,v[0]));Bo.append((xx,v[-1]+1))
    f=[np.polyfit(*np.array(v).T,1) for v in (L,R,T,Bo)]
    def X(l,t): xx=(l[0]*t[1]+l[1])/(1-l[0]*t[0]); return [xx,t[0]*xx+t[1]]
    return np.float32([X(f[0],f[2]),X(f[1],f[2]),X(f[1],f[3]),X(f[0],f[3])])
def page(k):
    m=(C[k][...,0]>247).astype(np.uint8); m[960:]=0; m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((41,41),np.uint8)); m=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((9,9),np.uint8)); n,l,s,c=cv2.connectedComponentsWithStats(m); return quad(l==1+np.argmax(s[1:,4]))
PW,PH=720,932; rect=np.float32([[0,0],[PW,0],[PW,PH],[0,PH]]); O={}
for n,k in (('A',665),('B',704)):
    q=page(k); print(n,np.round(q).tolist()); H=cv2.getPerspectiveTransform(rect,q); O[n]=(k,np.linalg.inv(A[665])@H if n=='A' else H)
    im=cv2.warpPerspective(C[k],np.linalg.inv(H),(PW,PH),flags=cv2.INTER_CUBIC); im[(im.min(2)>243)]=(254,254,254); cv2.imwrite(V+f'public/media/plates/doc{n}.jpg',im,[1,93])
assert A[669] is not None; print('A quadros',sorted(A)[:12])
Hq=lambda G,k,n: G[k]@O[n][1] if n=='A' else G[k]@np.linalg.inv(G[704])@O[n][1]
def corners(H): return cv2.perspectiveTransform(rect[None],H)[0].ravel()
KA={k:corners(Hq(A,k,'A')) for k in range(652,677) if k in A and A[k] is not None}
base=np.float32([[[600,100],[1300,100],[1300,900],[600,900]]])
def man(p): return corners(cv2.getPerspectiveTransform(base,np.float32(p).reshape(1,4,2))@O['A'][1])
KA.update({677:man([510,315,960,170,1050,795,562,876]),680:man([476,350,835,207,900,745,547,868]),683:man([447,410,690,270,770,700,520,868]),686:man([425,440,560,370,650,660,500,865]),690:man([405,470,430,450,520,620,480,855])})

for k_,L_,R_,T_ in ((646,480,1400,-120),(648,532,1368,-32),(650,561,1346,24),(651,580,1332,50),(652,590,1326,62),(653,598,1321,70),(654,604,1316,77),(655,608,1311,82)):
    h_=(R_-L_)*1.3; KA[k_]=np.array([L_,T_,R_,T_,R_,T_+h_,L_,T_+h_],float)
ks=sorted(KA); arr=np.array([KA[k] for k in ks]); 
from numpy.polynomial import polynomial as Po
FA={}
for k in range(646,691):
    if k<0: c=[np.polyval(np.polyfit([x for x in ks if 652<=x<=662],arr[[i for i,x in enumerate(ks) if 652<=x<=662],j],2),k) for j in range(8)]
    else:
        w=[(i,x) for i,x in enumerate(ks) if abs(x-k)<=(1 if 656<k<677 else 0)]; c=arr[[i for i,_ in w]].mean(0) if w else [np.interp(k,ks,arr[:,j]) for j in range(8)]
    FA[k]=np.array(c)
print('A',{k:np.round(FA[k]).astype(int).tolist() for k in (648,650,653,656,660,672)})
FB={k:corners(Hq(B,k,'B')) for k in range(680,723)}
for k in range(674,680): FB[k]=FB[680]+(FB[680]-FB[684])/4*(680-k)
for k in range(723,769): FB[k]=corners(S[k]@np.linalg.inv(S[722])@Hq(B,722,'B'))
def tr(F,w,h):
    k=sorted(F); o=[]
    for x in k: H=cv2.getPerspectiveTransform(np.float32([[0,0],[w,0],[w,h],[0,h]]),np.float32(F[x]).reshape(4,2)); o.append(np.round((H/H[2,2]).ravel(),7).tolist())
    return dict(t0=k[0]/30,fps=30,margin=0,w=w,h=h,H=o)
# celular
BAD=[]
Q={k:np.array(v) for k,v in Q.items() if k>=755}; print('cel',Q[755].tolist(),Q.get(756).tolist())
Q[753]=np.array([937,486,943,476,944,712,938,722.]); Q[752.4]=np.array([939,520,941,520,941,690,939,690.]); 
if abs(Q[755][0]-900)>60: del Q[755]

for k_ in sorted(Q):
    if 757<=k_<=795:
        n_=[Q[x] for x in range(k_-3,k_+4) if x in Q and x!=k_]; m_=np.median(n_,0)
        if np.abs(Q[k_]-m_).max()>(28 if k_<766 else 12): print('fora',k_,np.round(Q[k_]-m_).tolist()); BAD.append(k_)
for b_ in BAD: del Q[b_]
kk=np.array(sorted(Q)); a=np.array([Q[k] for k in kk]); PHN={}
for k in range(753,802):
    c=[np.interp(k,kk,a[:,j]) for j in range(8)]
    if 772<=k<794: # suaviza ruído da máscara
        s=(kk>=770)&(kk<=794); c=[np.polyval(np.polyfit(kk[s],a[s,j],3),k) if j not in(4,) else np.interp(k,[772,776,780,794],[1126.3,1129,1131.5,1137]) for j in range(8)]
    PHN[k]=np.array(c)
os.makedirs(V+'public/media/phone',exist_ok=True)
for k in PHN:
    H=cv2.getPerspectiveTransform(np.float32([[0,0],[360,0],[360,640],[0,640]]),np.float32(PHN[k]).reshape(4,2)); cv2.imwrite(V+f'public/media/phone/{k}.jpg',cv2.warpPerspective(C[k],np.linalg.inv(H),(360,640),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE),[1,91])
# parede: placa e tempos
P=C[744].copy(); b=P[966:1062,612:1312]; u=np.clip(b.astype(float)/.35,0,255).astype(np.uint8); mm=cv2.dilate((b.min(2)>95).astype(np.uint8),np.ones((5,5),np.uint8)); mm[:6]=mm[-4:]=1; mm[:,:5]=mm[:,-5:]=1; P[966:1062,612:1312]=cv2.inpaint(u,mm,4,cv2.INPAINT_TELEA)
P=cv2.copyMakeBorder(P,60,60,90,90,cv2.BORDER_REPLICATE)
E_=C[752]; e=cv2.warpPerspective(E_,np.array([[1,0,90],[0,1,60],[0,0,1.]])@np.linalg.inv(S[752]),(2100,1200),borderValue=(237,241,243)); m=np.zeros((1200,2100),bool); m[:58]=m[1142:]=1; m[:,:88]=m[:,2012:]=1; ok=cv2.warpPerspective(np.ones((1080,1920),np.uint8),np.array([[1,0,90],[0,1,60],[0,0,1.]])@np.linalg.inv(S[752]),(2100,1200))>0; P[m&ok]=e[m&ok]; P[m&~ok]=np.where((P[m&~ok].min(1)>247)[:,None],P[m&~ok],(237,241,243))
P[:44]=P[1150:]=(237,241,243)
cv2.imwrite(V+'public/media/plates/wall.jpg',P,[1,93])
bw=(cv2.GaussianBlur(P[...,0],(0,0),1)>246); bg=(P[...,0]<243)&(P[...,0]>232)
rowp=[(np.mean([bw[y,x+90-0:x+90+190].mean() for x in (217,430,643,1072,1288)])) for y in range(1200)]
rr=[y-60 for y in range(1,1200) if rowp[y]>.6 and rowp[y-1]<=.6]; re=[y-60 for y in range(1,1200) if rowp[y]<=.6 and rowp[y-1]>.6]; print('linhas',rr,re)
cv2.imwrite('fr/w.jpg',cv2.resize(P,None,fx=.5,fy=.5,interpolation=cv2.INTER_AREA))
WK={}
for k in range(712,769): WK[k]=cv2.warpPerspective(C[k],np.linalg.inv(S[k]),(1920,1080),borderValue=(1,1,1))
pickle.dump({k:v[...,0] for k,v in WK.items()},open('wk.pkl','wb'))
json.dump(dict(A=tr(FA,PW,PH),B=tr(FB,PW,PH),phone=tr(PHN,360,640),wall=dict(t0=710/30,fps=30,margin=0,w=1920,h=1080,H=[np.round((S[k]/S[k][2,2]).ravel(),7).tolist() for k in range(710,769)])),open(V+'src/track/docs.json','w'),separators=(',',':'))
