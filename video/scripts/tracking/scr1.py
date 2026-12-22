from sf import *
import pickle,sys
w=sys.argv[1]
if w=='W':
    C=Clip(2203,2233)
    def mf(k): return mask(k,extra=[(int(1920*.31),110,1640,900),(0,0,1920,1080)] if 0 else [(620,105,1580,880)])
    G=sift_track(C,2221,range(2204,2233),mf,sim=False,minin=20,smooth=3,verbose=3)
    G2=sift_track(C,2224,range(2212,2233),lambda k:mask(k,extra=[(0,0,1920,int(np.interp(k,[2212,2224],[118,100]))),(0,0,600,1080),(1560,0,1920,1080),(0,480,1920,1080)]),sim=True,minin=6,smooth=0,verbose=1,ratio=.8)
    pickle.dump((G,G2),open('scrW.pkl','wb'))
if w=='S':
    C=Clip(2233,2343); bx=lambda k:int(np.interp(k,[2232,2234,2238,2250,2259,2268,2277,2286,2343],[235,215,200,180,205,255,275,285,240]))
    G=sift_track(C,2300,range(2233,2344),lambda k:mask(k,extra=[(bx(k),0,1920,1080)]),minin=16,smooth=9,verbose=6); pickle.dump(G,open('scrS.pkl','wb'))
if w=='T':
    C=Clip(2233,2343); G=track(C,2292,2233,2343,lambda k:mask(k,extra=[(0,0,400,1080),(0,0,1920,int(np.interp(k,[2232,2236,2240,2343],[70,30,0,0])))]),reg=False,verbose=0); pickle.dump(G,open('scrT.pkl','wb'))
