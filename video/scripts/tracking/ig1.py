from pt import *
C=Clip(896,1012)
box={'fb':(917,61,1005,149),'meta':(505,358,595,445),'tt':(1325,360,1416,448),'yt':(660,840,750,929),'rd':(1168,842,1258,930)}
T={n:C[975][y0:y1,x0:x1] for n,(x0,y0,x1,y1) in box.items()}
R={n:{} for n in T}
prev={n:((b[0]+b[2])/2,(b[1]+b[3])/2,90.) for n,b in box.items()}
def match(k,n,c,s,rad,ss):
    F=C[k]; best=(-1,)
    p=300; G=cv2.copyMakeBorder(F,p,p,p,p,cv2.BORDER_CONSTANT,value=(192,113,127))
    for q in ss:
        t=cv2.resize(T[n],(max(8,int(round(q))),)*2,interpolation=cv2.INTER_AREA if q<90 else cv2.INTER_LINEAR); h=t.shape[0]
        x0=int(max(0,c[0]+p-h/2-rad)); y0=int(max(0,c[1]+p-h/2-rad)); r=G[y0:y0+h+2*rad,x0:x0+h+2*rad]
        if r.shape[0]<h or r.shape[1]<h: continue
        m=cv2.matchTemplate(r,t,cv2.TM_CCOEFF_NORMED); _,v,_,l=cv2.minMaxLoc(m)
        if v>best[0]: best=(v,x0+l[0]+h/2-p,y0+l[1]+h/2-p,h)
    return best
for n in T:
    x,y,s=prev[n]; vx=vy=0
    for k in range(960,896,-1):
        b=match(k,n,(x+vx,y+vy),s,30 if k>930 else 60,np.unique(np.round(s*np.linspace(.94,1.06,5) if k>925 else s*np.linspace(.75,1.25,13))))
        if b[0]<.45: 
            if k<925: break
            continue
        if k<950: vx,vy=(b[1]-x),(b[2]-y)
        x,y,s=b[1:]; R[n][k]=[round(b[1],1),round(b[2],1),s,round(b[0],2)]
    x,y,s=prev[n]
    for k in range(960,1011):
        b=match(k,n,(x,y),s,30,[s]); 
        if b[0]<.4: break
        x,y=b[1:3]; R[n][k]=[round(x,1),round(y,1),s,round(b[0],2)]
import json; json.dump(R,open('icons.json','w'))
for n in R: print(n,{k:R[n][k] for k in sorted(R[n]) if k<945 and (k<925 or k%5==0) or k>995 and k%2==0})
