import pl1,pickle,json
from pl1 import *
from multiprocessing import Pool
pl1.D=D=.255
P=pickle.load(open('pill.pkl','rb')); T=cv2.resize(cv2.imread('fr/m.jpg'),(N,N),interpolation=cv2.INTER_AREA).astype(np.float32)
Ts=T.copy(); 
def spin(p,a): 
    q=p.copy(); q[3:]=(Ro.from_rotvec(p[3:])*Ro.from_rotvec([0,0,a])).as_rotvec(); return q
def job(k):
    best=None
    for a in ([0] if k<556 else np.radians(range(0,360,30))):
        r=fit(spin(P[k],a),k,T,70,(3,3,4,.06,.06,.1))
        if best is None or r[1]<best[1]: best=r
    r=fit(best[0],k,T,160,(3,3,4,.05,.05,.05)); return k,r[0],r[1]
if __name__=='__main__':
    ks=sorted(P)
    with Pool(3) as po: R=dict((k,p) for k,p,e in po.imap_unordered(job,ks) if [print(k,np.round(p,2).tolist(),round(e,2),flush=True)] )
    pickle.dump(R,open('pill2.pkl','wb'))
    cv2.imwrite('fr/o.jpg',np.vstack([np.hstack([np.vstack([im(k),render(R[k],T)]) for k in ks]) for ks in ([524,526,528,534,536,538],[546,549,552,554,555,556],[557,558,560,562,563,564],[565,566,567,559,561,540])]).astype(np.uint8))
