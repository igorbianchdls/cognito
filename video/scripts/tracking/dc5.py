import pickle,numpy as np,json
W=pickle.load(open('wk.pkl','rb')); ks=sorted(W); XS=[4+213.3*i for i in range(-1,10)]; YS=[-14,270,555,839]; ph=json.load(open('VIDEO/src/track/docs.json'))
def fr(k,x0,y0,x1,y1):
    a=W[k][max(0,int(y0)):max(0,int(y1)),max(0,int(x0)):max(0,int(x1))]
    if a.size<200: return None,None
    v=a>1
    v&=~((a<205)); 
    if v.mean()<.35: return None,None
    return np.where(v,np.clip((a.astype(float)-239)/12,0,1),np.nan),v
IN=[];OUT=[]
for r,y in enumerate(YS):
    ri=[];ro=[]
    for x in XS:
        s=[]; o=[]
        for k in ks:
            f,v=fr(k,x+4,y+4,x+188,y+245); s.append(np.nan if f is None else np.nanmean(f))
        s=np.array(s); K=np.array(ks); a=(K<747)&~np.isnan(s); b=(K>742)&~np.isnan(s)
        def cross(kk,ss,up):
            for i in range(1,len(kk)):
                if (ss[i-1]<.5<=ss[i]) if up else (ss[i-1]>=.5>ss[i]): return kk[i-1]+(.5-ss[i-1])/(ss[i]-ss[i-1])*(kk[i]-kk[i-1])
            return None
        c=cross(K[a],s[a],True); d=cross(K[b],s[b],False); 
        if c is None and a.sum() and s[a][0]>=.5: c=-1.  # já estava
        ri.append(None if c is None else round(float(c),1)); ro.append(None if d is None else round(float(d),1))
    IN.append(ri);OUT.append(ro); print(ri,ro)
# curvas padrão alinhadas ao cruzamento
for nm,T,rng in (('in',IN,range(-8,16)),('out',OUT,range(-14,16))):
    acc={j:[] for j in rng}
    for r,y in enumerate(YS):
        for c,x in enumerate(XS):
            t=T[r][c]
            if not t or t<0: continue
            for j in rng:
                k=round(t)+j
                if k in W:
                    f,v=fr(k,x+4,y+4,x+188,y+245)
                    if f is not None: acc[j].append(np.nanmean(f))
    print(nm,[(j,round(float(np.median(v)),2)) for j,v in acc.items() if v])
# perfil vertical na saída
f=[]
for j in range(-12,12,2):
    pr=[]
    for r in (1,2):
        for c in range(1,10):
            t=OUT[r][c]
            if t and round(t)+j in W:
                g,_=fr(round(t)+j,XS[c]+130,YS[r]+3,XS[c]+186,YS[r]+246)
                if g is not None: pr.append(np.nanmean(g,1)[:240])
    print(j,np.round(np.nanmedian(pr,0)[::24],2).tolist())
json.dump(dict(IN=IN,OUT=OUT),open('cells.json','w'))
