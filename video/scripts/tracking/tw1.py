from sf import *
import pickle
C=Clip(2890,2992); cap=[(300,960,1620,1075)]
def m(k): return mask(k,extra=cap+[(0,0,1920,285)])
G=sift_track(C,2955,range(2893,2990),m,minin=14,smooth=0,verbose=0); Z={}
p=np.float32([[[200,350],[1700,350],[1700,850],[200,850]]])
for k in sorted(G):
    A,_=cv2.estimateAffinePartial2D(p[0],cv2.perspectiveTransform(p,G[k])[0]); Z[k]=np.vstack([A,[0,0,1]])
    if k%4==0: print(k,np.round([A[0,0],A[0,1],A[0,2],A[1,2]],4).tolist())
pickle.dump(Z,open('tw.pkl','wb'))
