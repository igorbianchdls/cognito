from sf import *
import pickle
C=Clip(1918,1968)
m=lambda k:mask(k,extra=[(0,0,1920,400)] if k==1926 else [])
A=sift_track(C,1926,range(1932,1950,2),lambda k:mask(k),mref=mask(1926,extra=[(700,0,1200,380)]),sim=True,minin=8,smooth=0,verbose=2)
B=sift_track(C,1964,range(1932,1950,2),lambda k:mask(k),sim=True,minin=8,smooth=0,verbose=2)
A2=sift_track(C,1926,[1963,1964],lambda k:mask(k),mref=mask(1926,extra=[(700,0,1200,380)]),sim=True,minin=6,smooth=0,verbose=1,ratio=.8)
for k in range(1932,1950,2):
    if k in A and k in B: M=np.linalg.inv(B[k])@A[k]; print(k,M.round(4).tolist()[:2])
C=Clip(1912,1944); A=sift_track(C,1926,range(1912,1942),lambda k:mask(k),mref=mask(1926,extra=[(700,0,1200,380)]),sim=True,minin=8,smooth=0,verbose=6); pickle.dump(A,open('wfA.pkl','wb'))
