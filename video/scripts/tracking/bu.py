from pt import *
import os
C=Clip(492,520); os.makedirs(V+'public/media/bust',exist_ok=True)
for k in range(494,519):
    f=C[k].copy(); b=f[968:1062,650:1270]; m=((b.min(2)>70)).astype(np.uint8); m=cv2.dilate(m,np.ones((5,5),np.uint8)); u=np.clip(b.astype(float)/.35,0,255).astype(np.uint8); m[:8]=m[-8:]=1; m[:,:10]=m[:,-10:]=1
    f[968:1062,650:1270]=cv2.inpaint(u,m,5,cv2.INPAINT_TELEA); cv2.imwrite(V+f'public/media/bust/{k}.jpg',f,[1,92])
cv2.imwrite('fr/b.jpg',cv2.resize(np.hstack([C[492],C[494],f]),None,fx=.33,fy=.33))
