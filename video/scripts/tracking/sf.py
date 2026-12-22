from pt import *
from scipy.signal import savgol_filter
sf_=cv2.SIFT_create(5000,contrastThreshold=.012); CQ=np.float32([[[0,0],[1920,0],[1920,1080],[0,1080]]])
def sift_track(C,ref,ks,mf,mref=None,sim=False,minin=20,smooth=5,verbose=6,ratio=.72):
    """H[k]: ref -> k, cada quadro casado direto com o de referência (sem deriva)."""
    kp,d=sf_.detectAndCompute(cv2.cvtColor(C[ref],6),mref if mref is not None else mf(ref)); A=np.float32([p.pt for p in kp]); out={}
    from concurrent.futures import ThreadPoolExecutor
    def one(k):
        kq,dq=cv2.SIFT_create(5000,contrastThreshold=.012).detectAndCompute(cv2.cvtColor(C[k],6),mf(k))
        if dq is None or len(kq)<10: return k,None,0
        B=np.float32([p.pt for p in kq]); ma=[a for a,b in cv2.BFMatcher().knnMatch(d,dq,k=2) if a.distance<ratio*b.distance]
        if len(ma)<10: return k,None,len(ma)
        M,n=fit(A[[a.queryIdx for a in ma]],B[[a.trainIdx for a in ma]],sim,2.); return k,M,n
    with ThreadPoolExecutor(4) as ex:
        for k,M,n in ex.map(one,ks):
            if M is not None and n>=minin: out[k]=(M,n)
    bad=[k for k in ks if k not in out]; print('sem casamento:',bad)
    P={k:cv2.perspectiveTransform(CQ,h)[0].ravel() for k,(h,n) in out.items()}; kk=np.array(sorted(P)); V=np.array([P[k] for k in kk])
    for k in kk:
        if verbose and k%verbose==0: print(k,out[k][1],P[k].round().astype(int).tolist())
    gr=np.arange(kk[0],kk[-1]+1); W=np.stack([np.interp(gr,kk,V[:,j]) for j in range(8)],1)
    if smooth and len(gr)>smooth: W=savgol_filter(W,smooth,2,axis=0)
    return {int(k):cv2.getPerspectiveTransform(CQ[0],np.float32(W[i]).reshape(4,2)) for i,k in enumerate(gr)}
