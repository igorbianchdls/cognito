from sf import *
import pickle,sys
w=sys.argv[1]
if w=='I':
    C=Clip(1764,1857)
    r=mask(1840); r[215:900,:]=0; r=mask(1840)
    G=sift_track(C,1840,range(1792,1857),lambda k:mask(k),minin=20,smooth=3,verbose=6); pickle.dump(G,open('insB.pkl','wb'))
if w=='J':
    C=Clip(1764,1800); G=sift_track(C,1792,range(1766,1800),lambda k:mask(k,extra=[(780,250,1350,860)]),minin=14,smooth=0,verbose=3); pickle.dump(G,open('insA.pkl','wb'))
if w=='D':
    C=Clip(840,870); G=sift_track(C,862,range(842,870),lambda k:mask(k),minin=18,smooth=0,verbose=2); pickle.dump(G,open('dasB.pkl','wb'))
if w=='E':
    C=Clip(798,848); G=sift_track(C,840,range(800,848),lambda k:mask(k),minin=12,smooth=0,verbose=3); pickle.dump(G,open('dasA.pkl','wb'))
