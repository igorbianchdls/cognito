from sf import *
import json,pickle
C=Clip(644,772); cap=[(440,960,1480,1075)]
A=sift_track(C,669,range(648,690),lambda k:mask(k,extra=cap+([(560,0,1400,int((k-673)*110+330))] if 673<k<679 else [(600,0,1500,1080)] if k>=679 else [])),minin=14,smooth=0,verbose=0)
B=sift_track(C,701,range(676,723),lambda k:mask(k,extra=cap+([(0,0,600,1080)] if k<700 else [(0,0,600,1080),(1300,0,1920,1080),(0,700,1920,1080)] if k>=711 else [])),minin=14,smooth=0,verbose=0)
pickle.dump((A,B),open('docs.pkl','wb'))
q=np.float32([[[600,100],[1300,100],[1300,900],[600,900]]])
for n,G in (('A',A),('B',B)):
    for k in sorted(G): print(n,k,np.round(cv2.perspectiveTransform(q,G[k])[0]).astype(int).ravel().tolist())
