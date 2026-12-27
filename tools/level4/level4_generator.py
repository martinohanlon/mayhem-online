"""Builds Mayhem level 4: art PNG and BMP, collision BMP, minimap, platform list.
Needs: pip install numpy scipy pillow
Run:   python level4_generator.py [output_folder]
"""
import os, sys
OUT=sys.argv[1] if len(sys.argv)>1 else "."
os.makedirs(OUT,exist_ok=True)
import numpy as np, json
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
W,H=792,1200
rng=np.random.default_rng(7)
Y,X=np.mgrid[0:H,0:W]

def noise(scale,seed):
    r=np.random.default_rng(seed)
    g=r.random((H//scale+3,W//scale+3))*2-1
    return ndi.zoom(g,scale,order=3)[:H,:W]

# name: (deck xmin, xmax, yflat). First four are start bases.
P=[(110,175,213),(700,760,165),(185,245,1110),(560,625,1125),
   (45,100,585),(375,430,305),(445,510,665),(635,690,500),(300,365,918)]

# chambers (cx,cy,rx,ry) and tunnels (width, points)
CH=[(150,158,108,88),(690,125,85,92),(195,1055,118,88),(610,1070,125,88),
    (105,535,82,92),(405,250,88,82),(468,612,160,125),(668,452,92,88),(335,868,105,85)]
TU=[(84,[(215,135),(300,80),(385,110),(410,215)]),            # A-E over the top
    (78,[(440,235),(505,160),(580,190),(665,130)]),            # E-B
    (80,[(105,215),(70,300),(150,385),(75,460),(100,520)]),    # A-F zigzag
    (82,[(215,190),(245,290),(230,400),(320,455),(400,560)]),  # A-core
    (76,[(405,290),(380,370),(470,420),(455,530)]),            # E-core
    (80,[(660,135),(640,230),(650,300),(610,330),(600,400),(660,440)]),  # B-G
    (78,[(640,500),(575,590),(540,610)]),                      # G-core
    (80,[(690,430),(742,500),(742,590),(690,700),(740,800),(690,900),(720,990),(650,1045)]), # G-D east shaft
    (78,[(145,560),(145,640),(75,700),(95,790),(55,900),(75,990),(150,1045)]),  # F-C west shaft
    (80,[(150,580),(235,640),(200,730),(285,790),(330,850)]),  # F-H
    (76,[(440,690),(420,770),(350,800),(340,850)]),            # core-H
    (78,[(555,660),(590,750),(510,830),(560,930),(600,1020)]), # core-D
    (70,[(380,890),(420,985)]),
    (80,[(230,1050),(310,1030),(420,985)])]                    # C-H

free=np.zeros((H,W),bool)
for cx,cy,rx,ry in CH: free|=((X-cx)/rx)**2+((Y-cy)/ry)**2<=1
for w,pts in TU:
    im=Image.new('1',(W,H),0); d=ImageDraw.Draw(im)
    w+=18; d.line(pts,fill=1,width=w)
    for x,y in pts: d.ellipse([x-w/2,y-w/2,x+w/2,y+w/2],fill=1)
    free|=np.array(im)
# jagged cave walls
dx=noise(48,1)*8+noise(16,2)*4+noise(6,3)*1.5
dy=noise(48,4)*8+noise(16,5)*4+noise(6,6)*1.5
free=free[np.clip((Y+dy).astype(int),0,H-1),np.clip((X+dx).astype(int),0,W-1)]
# floating boulders in the big chamber
for cx,cy,r in [(392,575,30),(548,575,22)]:
    free&=~((X-cx+noise(10,8)*6)**2+(Y-cy+noise(10,9)*6)**2<r*r)
border=14+noise(20,10)*5
free&=(X>border)&(X<W-1-border)&(Y>border)&(Y<H-1-border)

# rock ledges under each deck
ledge=Image.new('1',(W,H),0); d=ImageDraw.Draw(ledge)
for i,(a,b,y) in enumerate(P):
    m=(a+b)//2
    d.polygon([(a,y+4),(b,y+4),(b+3,y+16),(b-8,y+32),(m+6,y+46),(m-9,y+40),(a+5,y+28),(a-3,y+14)],fill=1)
ledge=np.array(ledge)
ledge=ledge[np.clip((Y+noise(7,11)*3).astype(int),0,H-1),np.clip((X+noise(7,12)*3).astype(int),0,W-1)]
decks=np.zeros((H,W),bool); clear=np.zeros((H,W),bool)
for a,b,y in P:
    decks[y+1:y+7,a:b+1]=True
    ledge[y+1:y+9,a:b+1]=True
    clear[y-76:y+1,a-7:b+8]=True

def disk(r):
    y,x=np.mgrid[-r:r+1,-r:r+1]; return x*x+y*y<=r*r+r
D=disk(28)
def opened(f):
    p=np.pad(f,30)
    return ndi.binary_opening(p,D)[30:-30,30:-30]

free=(free|clear)&~ledge&~decks
free=opened(free)|(clear&~decks)

def poly(pts):
    im=Image.new('1',(W,H),0); ImageDraw.Draw(im).polygon(pts,fill=1); return np.array(im)
def warp(m): return m[np.clip((Y+dy*.6).astype(int),0,H-1),np.clip((X+dx*.6).astype(int),0,W-1)]
# earlier edit: remove the dead-end spur
free|=poly([(343,396),(362,404),(395,422),(432,434),(432,465),(456,480),(456,530),(418,530),(390,480),(334,417)])
# earlier edit: detach the lower spike
free|=(X>=498)&(X<=592)&(Y>452-((X-543)/32)**2*10)&(Y<533)
# open up: cut the long pillars and prongs that walled the map into narrow lanes
cuts=np.zeros((H,W),bool)
for pts in [[(540,745),(620,715),(720,750),(725,990),(560,1000),(535,900)],     # right pillar, lower half
            [(385,830),(470,790),(560,815),(560,1000),(470,1015),(395,960)],    # centre pillar, middle
            [(230,640),(300,590),(400,640),(410,775),(280,775),(240,720)],      # diagonal mass, tail
            [(262,350),(315,335),(360,370),(355,440),(270,440)],                # top mass, left prong
            [(478,385),(525,345),(595,400),(595,475),(490,475)],                # top mass, right prong
            [(95,300),(170,282),(230,320),(220,375),(100,370)],                 # top-left pillar, tip
            [(95,670),(190,660),(200,745),(150,775),(100,745)]]:                # lower-left horn
    cuts|=poly(pts)
free|=warp(cuts)
# thin every remaining wall and rock from its open side
rock=ndi.distance_transform_edt(np.pad(~free,30,mode='edge'))[30:-30,30:-30]>9
rock=(rock|ledge|decks)&~clear|decks
rock=ndi.binary_opening(np.pad(rock,30,mode='edge'),disk(7))[30:-30,30:-30]
rock|=(ledge&~clear)|decks
free=~rock
# edit 3: wrap-around tunnel through both side walls; identical profile at the two edges so the seam matches
edge_d=np.minimum(X,W-1-X)
H0,R,Df=52,34,36            # half height in the throat, flare height, lip depth
dy0=np.abs(Y-703)
half=H0+R*(1-np.sqrt(1-np.clip(edge_d/Df,0,1)**2))
rock=~free
rock|=(edge_d<=Df)&(dy0>=half)&(dy0<H0+R+14)
rock&=~((edge_d<=Df)&(dy0<half))
rock&=~((edge_d>Df)&(edge_d<60)&(dy0<H0+14))
# blend the lips into the existing walls: fill slits, then round off corners
win=(edge_d<112)&(dy0<H0+R+40)
def morph(op,m,r): return op(np.pad(m,40,mode='edge'),disk(r))[40:-40,40:-40]
blend=morph(ndi.binary_closing,rock,20)&~((edge_d<=Df+6)&(dy0<half-1))&~clear
blend=morph(ndi.binary_opening,blend,9)
rock[win]=blend[win]
rock|=decks
free=~rock
# ridge between the two bottom bases keeps them far apart by flight path
free&=~warp(poly([(400,1085),(428,1010),(446,950),(462,928),(482,940),(486,1000),(484,1085)]))
free&=~poly([(531,558),(545,548),(553,532),(561,532),(575,559),(567,585),(556,600),(533,590)])
clear_keep=clear
# crystals: small shards rooted in rock, pointing into open space
solid=~free
dist=ndi.distance_transform_edt(solid); 
gy,gx=np.gradient(ndi.gaussian_filter(solid.astype(float),7))
edge=np.argwhere(solid&ndi.binary_dilation(free))
rng.shuffle(edge)
cry=np.zeros((H,W),np.uint8); placed=[]
def topo(f):
    c=ndi.distance_transform_edt(np.pad(f,1))[1:-1,1:-1]>29
    big=lambda m:int((np.bincount(ndi.label(m)[0].ravel())[1:]>30).sum())
    return big(c),big(~c)
base=topo(free)
for y,x in edge:
    if len(placed)>=30: break
    if (x<80 or x>W-80) and 590<y<820: continue
    if 490<x<620 and 470<y<640: continue
    if x<24 or x>W-24 or y<24 or y>H-24: continue
    if any((x-px)**2+(y-py)**2<95**2 for py,px in placed): continue
    if any(a-28<x<b+28 and yy-95<y<yy+20 for a,b,yy in P): continue
    n=np.array([-gx[y,x],-gy[y,x]]); 
    if np.hypot(*n)<1e-4: continue
    n/=np.hypot(*n); kind=1+len(placed)%3
    im=Image.new('L',(W,H),0); d=ImageDraw.Draw(im)
    for ang,ln in [(-0.85,18),(-0.38,27),(0.1,31),(0.62,22)]:
        c,s=np.cos(ang),np.sin(ang); v=np.array([c*n[0]-s*n[1],s*n[0]+c*n[1]]); q=np.array([-v[1],v[0]])
        o=np.array([x,y])-n*8; tip=o+v*ln; mid=o+v*ln*.55
        d.polygon([tuple(o),tuple(mid+q*4.2),tuple(tip),tuple(mid-q*4.2)],fill=kind*4+2)
        d.polygon([tuple(o),tuple(mid+q*4.2),tuple(tip)],fill=kind*4+1)
        d.line([tuple(mid),tuple(tip)],fill=kind*4+3)
    a=np.array(im); a[clear]=0
    trial=free&(cry==0)&(a==0)
    if topo(trial)!=base: continue
    cry[a>0]=a[a>0]; placed.append((y,x))
free&=cry==0
n=np.array([0.,-1.]); o=np.array([557,543])
im=Image.new('L',(W,H),0); d=ImageDraw.Draw(im); kind=1
for ang,ln in [(-0.85,18),(-0.38,27),(0.1,31),(0.62,22)]:
    c,sn=np.cos(ang),np.sin(ang); v=np.array([c*n[0]-sn*n[1],sn*n[0]+c*n[1]]); q=np.array([-v[1],v[0]])
    tip=o+v*ln; mid=o+v*ln*.55
    d.polygon([tuple(o),tuple(mid+q*4.2),tuple(tip),tuple(mid-q*4.2)],fill=kind*4+2)
    d.polygon([tuple(o),tuple(mid+q*4.2),tuple(tip)],fill=kind*4+1)
    d.line([tuple(mid),tuple(tip)],fill=kind*4+3)
a=np.array(im); cry[a>0]=a[a>0]; free&=a==0
# latest marks: remove two small rocks, grow the diagonal island, add a new island
def drop_crystals(m):
    lab,_=ndi.label(cry>0,structure=np.ones((3,3)))
    cry[np.isin(lab,np.unique(lab[ndi.binary_dilation(m,iterations=6)&(cry>0)]))]=0
def add_crystal(x,y,nx,ny,kind):
    n=np.array([nx,ny],float); n/=np.hypot(*n); o=np.array([x,y])-n*8
    im=Image.new('L',(W,H),0); d=ImageDraw.Draw(im)
    for ang,ln in [(-0.85,18),(-0.38,27),(0.1,31),(0.62,22)]:
        c,sn=np.cos(ang),np.sin(ang); v=np.array([c*n[0]-sn*n[1],sn*n[0]+c*n[1]]); q=np.array([-v[1],v[0]])
        tip=o+v*ln; mid=o+v*ln*.55
        d.polygon([tuple(o),tuple(mid+q*4.2),tuple(tip),tuple(mid-q*4.2)],fill=kind*4+2)
        d.polygon([tuple(o),tuple(mid+q*4.2),tuple(tip)],fill=kind*4+1)
        d.line([tuple(mid),tuple(tip)],fill=kind*4+3)
    a=np.array(im); cry[a>0]=a[a>0]; free[a>0]=False
for pts in [[(286,276),(364,276),(364,366),(286,366)],[(362,546),(432,546),(432,610),(362,610)]]:
    m=poly(pts); drop_crystals(m); free|=m
grow=warp(poly([(182,447),(198,424),(226,413),(260,420),(292,452),(322,500),(331,546),(316,575),(270,570),(220,510)]))
new_isle=warp(poly([(268,706),(290,689),(318,692),(336,712),(331,737),(309,757),(286,750),(270,731)]))
drop_crystals(grow|new_isle)
free&=~(grow|new_isle)
add_crystal(292,453,.75,-.65,3)    # grown island, upper face
add_crystal(318,567,.6,.8,2)       # grown island, lower tip
add_crystal(300,752,-.1,1,1)       # new island, underside
# headroom: a little more sky over the top-right base (tools/check-level.ts wants 70 px above the ship)
sky=poly([(684,150),(690,72),(704,58),(730,52),(756,57),(768,72),(772,150)])
drop_crystals(sky&~free)
free|=sky&~decks
solid=~free

# ---- paint (indexed, no anti-aliasing) ----
pal=[(0,0,0)]
def ramp(cols,n):
    cols=np.array(cols,float); t=np.linspace(0,len(cols)-1,n)
    start=len(pal)
    for v in t:
        i=min(int(v),len(cols)-2); f=v-i
        c=(cols[i]*(1-f)+cols[i+1]*f)
        pal.append(tuple(min(255,int(round(k/4)*4)) for k in c))
    return start
ROCK=ramp([(20,16,32),(46,40,68),(82,74,110),(124,116,150),(170,162,190),(218,212,232)],32)
CRC={1:(90,240,225),2:(180,140,255),3:(255,110,210)}
CR={1:ramp([(0,96,100),(30,190,180),(190,255,240)],3),
    2:ramp([(72,36,132),(140,90,220),(220,190,255)],3),
    3:ramp([(120,24,96),(220,60,170),(255,180,230)],3)}
DECK=ramp([(255,250,160),(255,224,0),(200,150,0)],3)
CAP=ramp([(255,128,0),(160,64,0)],2)
# the landing places that are not start bases: dark and unlit, so they do not look like the glowing bases
DECK2=ramp([(112,88,48),(92,70,36),(68,50,26)],3)
CAP2=ramp([(84,52,20),(52,30,12)],2)

# cracked plates: warped Voronoi cells
def cells(step,seed):
    r=np.random.default_rng(seed)
    pts=np.array([(y+r.uniform(0,step),x+r.uniform(0,step)) for y in range(-step,H+step,step) for x in range(-step,W+step,step)])
    q=np.stack([Y+noise(9,seed+1)*4,X+noise(9,seed+2)*4],-1).reshape(-1,2)
    d,i=cKDTree(pts).query(q,2)
    return d.reshape(H,W,2),i[:,0].reshape(H,W),pts,r
d,idx,pts,r=cells(25,20)
tilt=r.normal(0,1,(len(pts),2)); tone=r.normal(0,1,len(pts))
rel=np.stack([Y,X],-1)-pts[idx]
L=np.array([-.75,-.65])
shade=.40+.07*tone[idx]+.13*(tilt[idx]@L)+(rel@L)/25*.16
shade+=noise(4,30)*.07+noise(2,31)*.04
crack=(d[...,1]-d[...,0])<1.8
d2,_,_,_=cells(9,40)
fine=((d2[...,1]-d2[...,0])<.9)&(noise(30,44)>.15)
shade[fine]-=.13; shade[crack]=.07
# depth and rim light
di=ndi.distance_transform_edt(solid)
sm=ndi.gaussian_filter(solid.astype(float),5); ny,nx=np.gradient(sm)
m=np.hypot(nx,ny)+1e-9
lit=((-ny/m)*L[0]+(-nx/m)*L[1])
rim=np.clip(1-di/14,0,1)
shade=shade*(.55+.45*np.clip(1-(di-10)/55,0,1))+rim*(.12+.22*lit)
shade[(di<=1.5)&solid]=np.where(lit>0,.92,.42)[(di<=1.5)&solid]
idxim=np.zeros((H,W),np.uint8)
idxim[solid]=ROCK+np.clip((shade[solid]*31).round(),0,31).astype(np.uint8)
# crystals
for k in (1,2,3):
    for s in (1,2,3): idxim[(cry==k*4+s)&solid]=CR[k]+{1:1,2:0,3:2}[s]
for n,(a,b,y) in enumerate(P):
    DK,CP=(DECK,CAP) if n<4 else (DECK2,CAP2)   # the first four platforms are the start bases
    for j,c in enumerate([0,0,1,1,2,2]): idxim[y+1+j,a:b+1]=DK+c
    for x0 in (a,b-6):
        idxim[y+1:y+7,x0:x0+7]=CAP; idxim[y+6,x0:x0+7]=CAP+1   # only the ends are lit, on every platform
    for x in range(a+12,b-10,9): idxim[y+4:y+7,x:x+2]=CP+1
solid=idxim>0
np.save(OUT+'/solid.npy',solid)
# ---- glow and sparkles: art only, never part of the collision mask. Ordered dither, no blending.
bayer=np.array([[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]])/16
B=np.tile(bayer,(H//4,W//4))
def glow(field,cols):
    global idxim
    base_i=ramp(cols,5)          # entry 0 is black
    lv=np.clip(field*4,0,4)
    lv=np.floor(lv+B).astype(int).clip(0,4)
    m=(~solid)&(lv>0)&(field>strength)
    idxim[m]=(base_i+lv[m]).astype(np.uint8); strength[m]=field[m]
strength=np.zeros((H,W))
tint={1:(10,120,120),2:(90,50,170),3:(150,30,120)}
for k in (1,2,3):
    src=((cry//4)==k)&(cry>0)
    d=ndi.distance_transform_edt(~src)
    glow(.85*np.exp(-d/13)*(d<42),[(0,0,0),tint[k]])
# base glow: soft amber halo along each start base (the first four platforms); the other landing places glow only at their two ends
for n,(a,b,y) in enumerate(P):
    dyy=y+1-Y
    for x0,x1 in ([(a,b)] if n<4 else [(a,a+6),(b-6,b)]):   # a start base glows along its whole deck, the other landing places only at their two ends
        dxx=np.maximum(np.maximum(x0-X,X-x1),0)
        d=np.hypot(dxx,np.where(dyy>0,dyy*.8,-dyy*2.2))
        glow(.9*np.exp(-d/12)*(d<38),[(0,0,0),(190,100,0)])
flat=[v for c in pal for v in c]+[0]*(768-3*len(pal))
out=Image.fromarray(idxim,'P'); out.putpalette(flat)
out.save(OUT+'/level4_concept.png'); out.save(OUT+'/Mayhem_Level4_Map_256c.bmp')
json.dump(P,open(OUT+'/P.json','w'))
print('colours',len(pal))

# collision mask in the level 6 format: 8-bit, 2 colours, black = empty, white = solid
import struct
rowsz=(W+3)//4*4
rows=np.zeros((H,rowsz),np.uint8); rows[:,:W]=solid[::-1]
data=rows.tobytes()+b'\0\0'
hdr=b'BM'+struct.pack('<IHHI',62+len(data),0,0,62)+struct.pack('<IiiHHIIiiII',40,W,H,1,8,0,len(data),2835,2835,2,2)
open(OUT+'/Mayhem_Level4_Collision.bmp','wb').write(hdr+bytes([0,0,0,0,255,255,255,0])+data)

# minimap
art=np.array(Image.open(OUT+'/level4_concept.png').convert('RGB'),float)
# 1/8 scale (99x150); average each 8x8 block so thin rock survives, then drop the faintest glow
m=art.reshape(150,8,99,8,3).mean((1,3))
m[m.max(2)<22]=0
for a,b,y in json.load(open(OUT+'/P.json')):
    m[(y+4)//8, a//8:b//8+1]=(255,224,0)   # pads stay visible at this size
im=Image.fromarray(m.round().astype(np.uint8)).quantize(64,dither=Image.Dither.NONE)
im.save(OUT+'/Mini_map4.bmp')
im.convert('RGB').save(OUT+'/minimap.png')
