from pt import *
import pickle,json
A,B=pickle.load(open('docs.pkl','rb')); W=pickle.load(open('wall.pkl','rb')); C=Clip(710,772)
E3=lambda M:np.vstack([M,[0,0,1]]).astype(float)
S={}
for k in range(721,751): S[k]=E3(W[k])
g=lambda k:cv2.GaussianBlur(cv2.cvtColor(C[k],cv2.COLOR_BGR2GRAY).astype(np.float32),(0,0),1)
P=g(744); s0=S[750][0,0]
for k in range(751,769):  # zoom puro em torno do ponto fixo
    best=None; I=g(k); I[300:840,780:1150]=241
    for s in np.arange(s0-.012,s0+.0005,.0005):
        M=np.array([[s,0,950*(1-s)],[0,s,533*(1-s)]],np.float32); w=cv2.warpAffine(P,M,(1920,1080),borderValue=241); m=(I<215)&(I>0); m[960:]=0
        if m.sum()<200: continue
        c=np.corrcoef(w[m],I[m])[0,1]
        if best is None or c>best[0]: best=(c,s)
    if best and best[0]>.3: s0=best[1]
    else: s0-=.0017
    S[k]=np.array([[s0,0,950*(1-s0)],[0,s0,533*(1-s0)],[0,0,1.]]); print(k,round(s0,4),best and round(best[0],2),end=' | ')
sim=lambda M:np.array([[M[0,0],0,M[0,2]],[0,M[0,0],M[1,2]],[0,0,1]])
b0=np.linalg.inv(B[722])
for k in range(710,721): S[k]=B[k]@b0@S[722]; S[k]/=S[k][2,2]
pickle.dump(S,open('S.pkl','wb'))
f=C[744].copy(); BB=f[966:1062,620:1262]; un=np.clip(BB.astype(float)/.35,0,255).astype(np.uint8)
im=C[744][...,0]; col=(cv2.erode((im[250:300]>247).astype(np.uint8),np.ones((1,5))).mean(0)); print()
def runs(v,th,mn):
    o=[];a=None
    for i,x in enumerate(list(v)+[0]):
        if x>th and a is None:a=i
        if x<=th and a is not None:
            if i-a>=mn:o.append((a,i))
            a=None
    return o
b=cv2.GaussianBlur(im,(0,0),1.2); xs=runs((b[262:290]>246).mean(0),.55,30); ys=runs((b[:,[440,445,450,890,895,1100]]>246).mean(1),.5,20); print(xs,ys)
# tiras de uma folha no tempo (contraste forçado)
def cell(k,x0,y0,x1,y1):
    w=cv2.warpPerspective(C[k],np.linalg.inv(S[k]),(1920,1080),flags=cv2.INTER_AREA)[y0:y1,x0:x1].astype(float); return np.clip((w-225)*8,0,255).astype(np.uint8)
rows=[]
for (x0,y0) in ((455,265),(230,265),(890,560),(1110,265)): rows.append(np.hstack([cell(k,x0-15,y0-10,x0+215,y0+275) for k in range(712,744,2)]))
rows.append(np.hstack([cell(k,440,255,670,540) for k in range(738,770,2)])); rows.append(np.hstack([cell(k,1095,255,1325,540) for k in range(738,770,2)]))
cv2.imwrite('fr/s.jpg',np.vstack(rows))
D=Clip(646,684); cv2.imwrite('fr/t.jpg',np.vstack([np.hstack([cv2.resize(np.clip((D[k].astype(float)-228)*9,0,255).astype(np.uint8),(480,270),interpolation=cv2.INTER_AREA) for k in r]) for r in ([646,647,648,649],[650,651,652,654],[656,674,675,676],[677,678,679,680],[681,682,683,658])]))
