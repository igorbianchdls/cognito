from pt import *; import json
from PIL import ImageFont
C=Clip(1008,1262); O={int(k):v for k,v in json.load(open('ch1.json')).items()}; M={}
for k,(L,H,B) in O.items():
    if L: h=L[1]-L[0]; yc=(L[0]+L[1])/2
    elif B and k>1212: h=B[2]/.742; yc=B[1]
    else: continue
    bx=B[0] if B and B[1]>500 and B[0]<1880 else (H[1]+(9.0 if k<1095 else 8.955)*h if H and H[0]>.6 and k>1019 else None)
    M[k]=[h,bx,yc]
ks=sorted(M); g=[k for k in ks if M[k][1] is not None]; al=np.arange(1012,1233); A=np.stack([np.interp(al,ks,[M[k][0] for k in ks]),np.interp(al,g,[M[k][1] for k in g]),np.interp(al,ks,[M[k][2] for k in ks])],1)
A=np.array([np.median(A[max(0,i-1):i+2],0) if 0<i<len(A)-1 else A[i] for i in range(len(A))]); A=np.array([A[max(0,i-1):i+2].mean(0) if 0<i<len(A)-1 else A[i] for i in range(len(A))])
json.dump(dict(k0=1012,v=A.round(2).tolist()),open(V+'src/track/chat.json','w'),separators=(',',':'))
F=ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-Regular.otf',1000); S="Hey Parker, what are 5 viral ads I could make this week?"; W=[F.getlength(S[:i])/1000 for i in range(len(S)+1)]
def g_(k): return cv2.cvtColor(C[k],cv2.COLOR_BGR2GRAY).astype(int)
for k in (1060,1104,1112,1120):
    h,bx,yc=A[k-1012]; r=g_(k)[int(yc-.05*h):int(yc+.05*h)].mean(0); x=np.where(r<244)[0]; t=np.where(g_(k)[int(yc-.25*h):int(yc+.25*h)].min(0)<170)[0]; print(k,'esq',(x[0]-bx)/h,'texto',(t[0]-bx)/h,(t[t<bx-60][-1]-bx)/h if (t<bx-60).any() else None)
z=[]
for k in range(1088,1205):
    h,bx,yc=A[k-1012]; a=g_(k)[int(yc-.3*h):int(yc+.3*h)]; m=(a<150); x1=min(1919,int(bx-.45*h)); c=np.where(m[:,:x1].any(0))[0]
    if not len(c): z.append((k,None)); continue
    r=c[-1]; col=m[:,max(0,r-6):r+1].sum(0).max()/h; z.append((k,round((r-bx)/h,3),'|' if col>.3 else '',))
print(z)
print({i:round(W[i],3) for i in (4,11,12,20,55)})
pos=[-13.14+.2917*w for w in W]; cnt={}
for q in z:
    k,r=q[0],q[1]
    if k<1095 or r is None: continue
    cnt[k]=int(np.argmin([abs(p+.0-r) for p in pos])) if q[2] else None
f=[k for k in cnt if cnt[k] is not None]; n=[int(round(np.interp(k,f,[cnt[a] for a in f]))) for k in range(1095,1170)]; n=np.maximum.accumulate(n).tolist(); print(n)
d=json.load(open(V+'src/track/chat.json')); d['typed']=n; json.dump(d,open(V+'src/track/chat.json','w'),separators=(',',':'))
a=g_(1148).astype(np.float32)[178:293,578:1728]; al=np.clip((250-a)/244*255,0,255).astype(np.uint8); cv2.imwrite(V+'public/media/chat_title.png',cv2.merge([np.zeros_like(al)]*3+[al])); h,bx,yc=A[1148-1012]; print('titulo em h:',(578-bx)/h,(178-yc)/h,1150/h,115/h)
