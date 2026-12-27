"""Checks the generated level (clearances, platforms, routes).
Run after the generator: python level4_check.py [output_folder]
"""
import os, sys
OUT=sys.argv[1] if len(sys.argv)>1 else "."
os.makedirs(OUT,exist_ok=True)
import numpy as np, json, itertools
from scipy import ndimage as ndi
from PIL import Image
from collections import deque
s=np.load(OUT+'/solid.npy'); P=json.load(open(OUT+'/P.json'))
im=Image.open(OUT+'/level4_concept.png'); print(im.size,im.mode,len(im.getcolors(256)))
free=~s; H,W=s.shape
# where a 56 px disk (r=27.5) can be centred
c=ndi.distance_transform_edt(np.pad(np.pad(free,((0,0),(64,64)),mode='wrap'),((1,1),(0,0))))[1:-1,64:-64]>27.5
lab,n=ndi.label(c)
big=1+np.argmax(np.bincount(lab.ravel())[1:])
c2=lab==big
print('components',n,sorted(np.bincount(lab.ravel())[1:],reverse=True)[:5])
node=[]
for a,b,y in P:
    cx,cy=(a+b)//2,y-35
    ys,xs=np.nonzero(c2); k=np.argmin((ys-cy)**2+(xs-cx)**2)
    node.append((ys[k],xs[k]))
    print('plat',a,b,y,'width',b-a+1,'snap dist',int(np.hypot(ys[k]-cy,xs[k]-cx)),'clear70',bool(free[y-70:y+1,a:b+1].all()),'deck',bool(s[y+1,a:b+1].all()))
G=c2[::4,::4]
def path(a,b,G):
    a=(a[0]//4,a[1]//4); b=(b[0]//4,b[1]//4)
    import heapq
    q=[(0,a)]; best={a:0}; par={}
    while q:
        d,u=heapq.heappop(q)
        if u==b:
            p=[u]
            while p[-1]!=a:p.append(par[p[-1]])
            return d*4,p
        if d>best[u]: continue
        for dy in(-1,0,1):
          for dx in(-1,0,1):
            v=(u[0]+dy,(u[1]+dx)%G.shape[1])
            if 0<=v[0]<G.shape[0] and 0<=v[1]<G.shape[1] and G[v]:
                nd=d+(1.414 if dy and dx else 1)
                if nd<best.get(v,1e18): best[v]=nd; par[v]=u; heapq.heappush(q,(nd,v))
    return None,None
g=np.zeros_like(G)
for i,j in itertools.combinations(range(4),2):
    d,p=path(node[i],node[j],G)
    # seal the middle of the shortest route and look for another
    L=len(p); G2=G.copy(); yy,xx=np.mgrid[0:G.shape[0],0:G.shape[1]]; W4=G.shape[1]
    alt=[]
    for f in (.3,.5,.7):
        y,x=p[int(L*f)]; H2=G.copy(); H2[(yy-y)**2+np.minimum(abs(xx-x),W4-abs(xx-x))**2<=15**2]=False
        d2,_=path(node[i],node[j],H2); alt.append(None if d2 is None else int(d2))
    print('bases',i+1,j+1,'path',int(d),'with route blocked at 30/50/70%:',alt)
for a in range(4):
    for b in range(9):
        for c_ in range(b+1,9): pass
ov=[(i,j) for i,j in itertools.combinations(range(len(P)),2) if not(P[i][1]<P[j][0] or P[j][1]<P[i][0])]
print('x overlaps',ov, 'solid fraction',s.mean())

print('seam rows open L/R',np.nonzero(free[:,0])[0][[0,-1]],'edges identical',bool((free[:,0]==free[:,-1]).all()),'open height',int(free[:,0].sum()))
