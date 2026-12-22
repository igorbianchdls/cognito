from pt import *
import json,pickle
C=Clip(718,802)
g=lambda k:cv2.GaussianBlur(cv2.cvtColor(C[k],cv2.COLOR_BGR2GRAY),(0,0),1.5)[::2,::2]
def sim(k,p):  # referência -> k: escala s, desloc (meia res)
    return p
R=744; W={R:np.eye(2,3,dtype=np.float32)}; mk=np.ones((540,960),np.uint8)*255; mk[480:,300:660]=0
for rng in (range(R-1,718,-1),range(R+1,771)):
    prev=W[R]; p2=prev
    for k in rng:
        d=-1 if k<R else 1; base=k-d; M=np.eye(2,3,dtype=np.float32)
        try: e,M=cv2.findTransformECC(g(base),g(k),M,cv2.MOTION_AFFINE,(3,60,1e-6),mk,5)
        except cv2.error: print('falha',k); 
        W[k]=(np.vstack([M,[0,0,1]])@np.vstack([W[base],[0,0,1]]))[:2].astype(np.float32); print(k,round(e,3),np.round([W[k][0,0],W[k][1,1],W[k][0,1],W[k][0,2]*2,W[k][1,2]*2],3).tolist())
for k in W: W[k]=W[k].copy(); W[k][:,2]*=2
pickle.dump(W,open('wall.pkl','wb'))
# celular
Q={}
for k in range(752,802):
    f=C[k].astype(int); m=(f.max(2)<215).astype(np.uint8); m[965:]=0; m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((15,15),np.uint8)); n,l,s,c=cv2.connectedComponentsWithStats(m); i=1+np.argmax(s[1:,4]); x,y,w,h,a=s[i]; m=l==i
    L=[];Rr=[];To=[];Bo=[]
    for yy in range(int(y+h*.2),int(y+h*.8),3):
        xs=np.where(m[yy])[0]; 
        if len(xs): L.append((yy,xs[0]));Rr.append((yy,xs[-1]+1))
    for xx in range(int(x+w*.25),int(x+w*.75),3):
        ys=np.where(m[:,xx])[0]; 
        if len(ys): To.append((xx,ys[0]));Bo.append((xx,ys[-1]+1))
    if len(To)<4: print('fino',k,x,y,w,h); continue
    fl=[np.polyfit(*np.array(v).T,1) for v in (L,Rr,To,Bo)]
    def X(lr,tb): a,b=lr;c,d=tb; xx=(a*d+b)/(1-a*c); return [round(float(xx),1),round(float(c*xx+d),1)]
    Q[k]=X(fl[0],fl[2])+X(fl[1],fl[2])+X(fl[1],fl[3])+X(fl[0],fl[3])
    if k%4==0: print('cel',k,Q[k])
pickle.dump(Q,open('phone.pkl','wb'))
