from sf import *
import pickle,sys
w=sys.argv[1]
if w=='F':
    C=Clip(1900,2094)
    def m1(k):
        m=mask(k); 
        v=MT.get(k)
        if v: cv2.circle(m,(int(v[0]),int(v[1])),int(v[2]*.6),0,-1)
        if k>=1974: m[:,1160:]=0
        return m
    r=np.zeros((1080,1920),np.uint8); r[165:905,300:1455]=255
    F2=sift_track(C,1964,range(1938,2095),m1,mref=r,minin=16,smooth=5,verbose=8)
    F1=sift_track(C,1926,range(1902,1950),m1,minin=10,smooth=0,verbose=4)
    pickle.dump((F1,F2),open('wfF.pkl','wb'))
if w=='W':
    C=Clip(1856,1918)
    for k in range(1857,1918,3):
        f=C[k].astype(int); r=f[540]; p=(r[:,0]-r[:,1]>40); xs=np.where(~p)[0]; c=f[:,300]; q=(c[:,0]-c[:,1]>40); ys=np.where(~q)[0]
        cr=lambda a:(a[:,2]-a[:,0]>8)
        x2=np.where(cr(f[620]))[0]; y2=np.where(cr(f[:,1250]))[0]
        print(k,'win',xs[0],xs[-1],ys[0],ys[-1],'creme',(x2[0],x2[-1]) if len(x2) else None,(y2[0],y2[-1]) if len(y2) else None)
if w[0]=='c':
    C=Clip(1998,2175); n=w[1]; ref,box={'A':(2034,None),'B':(2034,None),'C':(2163,None),'D':(2163,None)}[n],None
    ref=ref[0]; bx={'A':(1182,204,1430,684),'B':(1452,204,1700,684),'C':(2,2,3,3),'D':(3,3,4,4)}
    if n=='C': bx['C']=(485,292,710,726)
    if n=='D': bx['D']=(742,295,967,728)
    x0,y0,x1,y1=bx[n]; r=np.zeros((1080,1920),np.uint8); r[y0:y1,x0:x1]=255
    G=sift_track(C,ref,range(1998,2175),lambda k:mask(k),mref=r,sim=True,minin=8,smooth=0,verbose=6); pickle.dump((G,ref,bx[n]),open(f'wf{n}.pkl','wb'))
if w=='T':
    C=Clip(2096,2200); r=mask(2154); r[380:,240:1330]=0; r[:, :120]=0
    G=sift_track(C,2154,range(2100,2173),lambda k:mask(k),mref=r,minin=14,smooth=0,verbose=4)
    H=track(C,2168,2163,2200,lambda k:mask(k),sim=True,reg=False,verbose=2); pickle.dump((G,H),open('wfT.pkl','wb'))
