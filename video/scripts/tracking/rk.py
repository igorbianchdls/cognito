import json,numpy as np
P='VIDEO/src/track/carousel.json'; J=json.load(open(P))
K=[2782,2786,2790,2793,2796,2799]; Y=[290,155,0,-165,-365,-620]
L={2782:(236,560),2786:(240,640),2790:(258,717),2793:(228,900),2796:(228,1010),2799:(228,1050)}; Rr={2782:(1400,1728),2786:(1330,1715),2790:(1312,1708),2793:(1335,1700),2796:(1330,1692),2799:(1330,1690)}
I=lambda D,k,j:float(np.interp(k,K,[D[a][j] for a in K]))
for k in range(2782,2804):
    y=float(np.interp(k,K,Y)); new=[]; l=r=False
    for c in J['f'][k-2716]:
        if c[0] in('DB','DBx','GY','R','CY','TM'): 
            if c[0] in('DB','DBx','GY') or k>2795: continue
            if abs(c[4]-c[6])>90: continue
        if c[0]=='DH':
            wide=abs(c[4]-c[6])>130
            if wide and c[4]<900: continue
            if wide: continue
        if c[0] in('Mx','M','W','Wx','B','Bx','CU','CUx','IW','IWx') and not l:
            a,b=I(L,k,0),I(L,k,1); d,e=I(Rr,k,0),I(Rr,k,1); new+=[['DH',1.05,1,0,a,y+8,b,y+58,b,y+478,a,y+515],['DH',1.25,1,0,d,y+45,e,y+48,e,y+515,d,y+470]]; l=True
        new.append(c)
    J['f'][k-2716]=new
json.dump(J,open(P,'w'),separators=(',',':'))
