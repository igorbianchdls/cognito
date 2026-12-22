from pt import *; import json
C=Clip(1008,1262); out={}
def g(k): return cv2.cvtColor(C[k],cv2.COLOR_BGR2GRAY).astype(np.float32)
def lines(k):
    a=g(k)
    best=[]
    for x0 in (500,650,800,900,1000):
        r=a[:,x0:x0+120]; m=np.median(r,1); bg=np.median(m); d=[(bg-m[y]) - max(0,(bg-min(m[y-6],m[y+6])))*.0 for y in range(8,1072)]
        c=[y for y in range(300,900) if m[y]<min(m[y-5],m[y+5])-3 and m[y]==m[y-3:y+4].min() and r[y].std()<3]
        if len(c)>=2: best.append((c[0],c[-1]))
    return tuple(np.median(best,0)) if best else None
def sub(k,y,x0=640,x1=1000):
    a=g(k); r=np.median(a[int(y)-4:int(y)+5,x0:x1],1); w=np.clip(max(r[0],r[-1])-r,0,None); return float((w*np.arange(-4,5)).sum()/max(w.sum(),1e-3)+y)
def btn(k):
    a=g(k); b=(a<110).astype(np.uint8); b[950:]=0; n,l,s,c=cv2.connectedComponentsWithStats(b); r=[(s[i,4],i) for i in range(1,n) if .85<s[i,2]/s[i,3]<1.15 and s[i,4]>.55*s[i,2]*s[i,3] and s[i,2]>50 and s[i,0]+s[i,2]<1916]
    if not r: return None
    i=max(r)[1]; return [round(s[i,0]+s[i,2]/2,1),round(s[i,1]+s[i,3]/2,1),int(s[i,2]),int(s[i,3])]
L0=lines(1148); a=g(1148); print('1148',L0); b=(a<90); b[int(L0[0])-20:]=0; ys,xs=np.where(b); bb=(xs.min(),ys.min(),xs.max()+1,ys.max()+1); print('titulo',bb); T=a[bb[1]-6:bb[3]+6,bb[0]-6:bb[2]+6]; h0=L0[1]-L0[0]
for k in range(1012,1232):
    L=lines(k); B=btn(k); H=None
    if L:
        y1,y2=sub(k,L[0]),sub(k,L[1]); s=(y2-y1)/h0
        if s<.2: out[k]=(None,None,B); continue
        t=cv2.resize(T,None,fx=s,fy=s,interpolation=cv2.INTER_AREA); f=cv2.copyMakeBorder(g(k),400,400,900,900,cv2.BORDER_CONSTANT,value=254); y0=int((y1+y2)/2); f=f[:400+int(y1)-5]
        if t.shape[0]<f.shape[0]:
            r=cv2.matchTemplate(f,t,cv2.TM_CCOEFF_NORMED); _,mx,_,p=cv2.minMaxLoc(r); H=[round(mx,2),round(p[0]-900+6*s,1),round(p[1]-400+6*s,1)]
        L=[round(y1,2),round(y2,2)]
    out[k]=(L,H,B)
json.dump(out,open('ch1.json','w'))
for k in list(range(1012,1232,5)): print(k,out[k])
