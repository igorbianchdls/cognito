from pt import *
import pickle,sys
a,b=int(sys.argv[1]),int(sys.argv[2])
sf=cv2.SIFT_create(2500,contrastThreshold=.02)
REF={'A':(2034,(1182,204,1430,684)),'B':(2034,(1452,204,1700,684)),'C':(2163,(485,292,710,726)),'D':(2163,(742,295,967,728))}
D={}
for n,(k,(x0,y0,x1,y1)) in REF.items():
    f=Clip(k,k)[k]; r=np.zeros((1080,1920),np.uint8); r[y0:(612 if n in 'AB' else 662),x0:x1]=255
    p,d=cv2.SIFT_create(1500,contrastThreshold=.006).detectAndCompute(cv2.cvtColor(f,6),r); D[n]=(np.float32([q.pt for q in p]),d,np.float32([[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]]))
C=Clip(a,b); out={}
bf=cv2.BFMatcher()
for k in range(a,b+1):
    p,d=sf.detectAndCompute(cv2.cvtColor(C[k],6),mask(k)); Q=np.float32([q.pt for q in p])
    for n,(P,dd,c) in D.items():
        m=[x for x,y in bf.knnMatch(dd,d,k=2) if x.distance<.75*y.distance]
        M,i=fit(P[[x.queryIdx for x in m]],Q[[x.trainIdx for x in m]],True,2.5) if len(m)>=8 else (None,len(m))
        if M is not None and i>=8 and .3<np.hypot(M[0,0],M[1,0])<4: out[(n,k)]=(M,i)
pickle.dump(out,open(f'wfc_{a}.pkl','wb')); print(a,b,{n:sum(1 for q in out if q[0]==n) for n in D})
