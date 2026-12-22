from pt import *
R={n:{int(k):v for k,v in d.items()} for n,d in json.load(open('icons.json')).items()}
man={'yt':{901:(1010,520,80),902:(1035,600,105),903:(1051,680,130),905:(1069,908,165),907:(1082,1044,170),909:(1082,1124,160),911:(1056,1111,135),913:(1029,1088,118),915:(997,1066,110),917:(957,1047,104),919:(921,1030,101),921:(872,1006,98),923:(841,988,96)},
'rd':{896:(970,-60,60),897:(977,-20,65)},'fb':{903:(860,1130,20),904:(842,995,40),905:(820,846,58)},'meta':{909:(790,1210,150),910:(755,1080,148),911:(725,972,142)},'tt':{909:(960,-160,140),911:(1020,-70,132),912:(1050,-25,128)}}
drop={'yt':range(0,925),'rd':(904,905,906,907,908),'fb':(905,),'meta':(912,),'tt':(913,)}
hub={}; out={}
yt=R['yt']; base=np.median([yt[k][1] for k in range(970,980)])
dy={k:yt[k][1]-base for k in range(985,1010) if k in yt and k<1007}; dy.update({1007:-218,1008:-262,1009:-315,1010:-380,1011:-590,1012:-900,1013:-1200})
for n in R:
    d={k:v[:3] for k,v in R[n].items() if k<=960 and k not in drop[n]}; d.update(man[n]); ks=sorted(d); A=np.array([d[k] for k in ks],float)
    k0=ks[0]; kk=np.arange(k0,961); V_=np.stack([np.interp(kk,ks,A[:,j]) for j in range(3)],1)
    f=np.float64([np.median([R[n][k][j] for k in range(965,980)]) for j in range(2)]+[90.]); 
    for i,k in enumerate(kk):
        if k>938: u=min(1,(k-938)/16.); V_[i,2]=V_[i,2]*(1-u)+90*u
    W=V_.copy()
    for i in range(2,len(kk)-2):
        if kk[i]>910: W[i]=np.average(V_[i-2:i+3],axis=0,weights=[1,2,3,2,1])
    out[n]=dict(k0=int(k0),v=np.round(np.vstack([W,f]),1).tolist())
o=np.memmap('orig.rgb',np.uint8,'r').reshape(-1,270,480,3); wh=[]
for k in range(1006,1017):
    c=np.median(o[k][:,8:60].astype(float),1); wh.append(np.round(np.clip((c[:,0]-127)/127,0,1)[np.minimum(269,np.arange(0,271,15))],3).tolist())
json.dump(dict(icons=out,dy=dict(k0=985,v=[round(float(dy.get(k,0)),1) for k in range(985,1014)]),white=dict(k0=1006,v=wh)),open(V+'src/track/integ.json','w'),separators=(',',':'))
C=Clip(896,976); src={'rd':901,'yt':975,'fb':910,'meta':913,'tt':915}
for n,k in src.items():
    x,y,s=R[n][k][:3]; h=s/2-1; m=cv2.warpAffine(C[k],np.float32([[180/(2*h),0,-(x-h)*180/(2*h)],[0,180/(2*h),-(y-h)*180/(2*h)]]),(180,180),flags=cv2.INTER_CUBIC); cv2.imwrite(V+f'public/media/ig_{n}.jpg',m,[1,94])
print(json.load(open(V+'src/track/integ.json'))['dy'])
cv2.imwrite('fr/o.jpg',np.hstack([cv2.imread(V+f'public/media/ig_{n}.jpg') for n in src]))
