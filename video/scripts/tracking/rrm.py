import json,glob,numpy as np,sys
P='VIDEO/src/track/carousel.json'; J=json.load(open(sys.argv[1])); R={}
for f in glob.glob('rr_*.json'): R.update(json.load(open(f)))
F=J['f']; used=set(); nt=0; nc=0
for k in range(len(F)):
  for i in range(len(F[k])):
    if (k,i) in used: continue
    ch=[(k,i)]; used.add((k,i))
    while ch[-1][0]+1<len(F):
        kk,ii=ch[-1]; c=F[kk][ii]; q=[(abs(d[4]-c[4])+abs(d[6]-c[6]),j) for j,d in enumerate(F[kk+1]) if d[0]==c[0] and (kk+1,j) not in used]
        if not q or min(q)[0]>400: break
        j=min(q)[1]; ch.append((kk+1,j)); used.add((kk+1,j))
    g=[(n,np.array(R[f'{a+J["k0"]}_{b}'][1])-F[a][b][4:12]) for n,(a,b) in enumerate(ch) if f'{a+J["k0"]}_{b}' in R]
    if len(g)<3: continue
    x=[a for a,_ in g]; V=np.array([v for _,v in g]); md=np.array([np.median(V[[abs(a-c)<=2 for c in x]],0) for a in x]); keep=np.abs(V-md).max(1)<26; x=np.array(x)[keep]; V=V[keep]
    if len(x)<3: continue
    n=np.arange(len(ch)); D=np.array([np.interp(n,x,V[:,j]) for j in range(8)]).T; w=np.clip(1-np.array([min(abs(a-x)) for a in n])/10,0,1)[:,None]; D*=w
    D=np.array([D[max(0,a-1):a+2].mean(0) if 0<a<len(D)-1 else D[a] for a in n])
    for a,(kk,ii) in enumerate(ch): F[kk][ii][4:12]=[round(float(u+d),1) for u,d in zip(F[kk][ii][4:12],D[a])]
    nt+=1; nc+=len(x)
print('trilhas',nt,'cartões corrigidos',nc); json.dump(J,open(P,'w'),separators=(',',':'))
