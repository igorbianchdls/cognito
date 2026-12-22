import json,glob,numpy as np,sys
P='VIDEO/src/track/carousel.json'; J=json.load(open(P)); F=J['f']; R={}
for f in glob.glob('rs_*.json'): R.update(json.load(open(f)))
used=set(); 
for k in range(len(F)):
  for i in range(len(F[k])):
    if (k,i) in used: continue
    ch=[(k,i)]; used.add((k,i))
    while ch[-1][0]+1<len(F):
        kk,ii=ch[-1]; c=F[kk][ii]; q=[(abs(d[4]-c[4])+abs(d[6]-c[6]),j) for j,d in enumerate(F[kk+1]) if d[0]==c[0] and (kk+1,j) not in used]
        if not q or min(q)[0]>400: break
        ch.append((kk+1,min(q)[1])); used.add(ch[-1])
    r=[R.get(f'{a+2716}_{b}') for a,b in ch]; nm=F[k][i][0]; W={}
    for x in r:
        if x and len(x)>2 and x[0]>1500 and x[1]<.5:
            for n,v in x[2].items(): W[n]=W.get(n,0)+v*x[0]
    tot=sum(x[0] for x in r if x and len(x)>2 and x[0]>1500 and x[1]<.5) or 1; top=sorted(((v/tot,n) for n,v in W.items()),reverse=True)[:3]
    g=[x[3] if x and len(x)>2 and x[1]<.4 and x[0]>400 else None for x in r]; hid=[a+2716 for (a,b),x in zip(ch,r) if x and x[1]>.6]
    print(nm,ch[0][0]+2716,ch[-1][0]+2716,'area',int(tot/len(ch)),[(n,round(v,2)) for v,n in top],'atual',round(W.get(nm,0)/tot,2),'ganho',[round(v,2) for v in g if v][::8],'brilho',F[k][i][1],'fundo',len(hid),hid[:1],hid[-1:])
    if 'apply' in sys.argv:
        new=nm
        pass
        if nm=='DH' and ch[0][0]+2716==2736: pass
        if top and top[0][0]>.8 and top[0][0]>W.get(nm,0)/tot+.15: new=top[0][1]
        n=np.arange(len(ch)); x_=[a for a in n if g[a]]; 
        for a,(kk,ii) in enumerate(ch):
            c=F[kk][ii]; c[0]=new
            if len(x_)>3 and new==nm: 
                G=np.interp(n,x_,[g[q] for q in x_]); c[1]=round(float(np.clip(np.median(G[max(0,a-2):a+3]),.1,2.2)),3)
            if r[a] and r[a][1]>.6: c[2]=0
if 'apply' in sys.argv: json.dump(J,open(P,'w'),separators=(',',':'))
