"""uso: python3 -I view.py out.jpg t1 t2 ... -> linhas orig|rep (480x270 cada)"""
import sys, numpy as np, cv2
W,H=480,270
o=np.memmap('orig.rgb',np.uint8,'r').reshape(-1,H,W,3); r=np.memmap('rep.rgb',np.uint8,'r').reshape(-1,H,W,3)
rows=[]
for t in sys.argv[2:]:
    i=int(round(float(t)*30)); a=o[i].copy(); b=r[i].copy()
    cv2.putText(a,t,(5,20),0,0.6,(255,0,0),2)
    rows.append(np.hstack([a,np.full((H,4,3),255,np.uint8),b]))
cv2.imwrite(sys.argv[1],cv2.cvtColor(np.vstack(rows),cv2.COLOR_RGB2BGR),[cv2.IMWRITE_JPEG_QUALITY,85])
