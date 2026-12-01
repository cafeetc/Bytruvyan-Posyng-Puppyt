"""Rebuild SVG geometry from preserved authored PNGs. Requires Pillow, numpy, OpenCV.
Organic contours remain traced; small circular markers normalize to true circles.
Registration uses explicit source/rig landmark pairs, never image stretching.
"""
from pathlib import Path
import json, math
import cv2
import numpy as np
from PIL import Image
root=Path(__file__).resolve().parents[1]
# source part, owners, source anchor pair, existing rig anchor pair
entries=[
(1,['lumbar'],(1319,988,1320,630),(824,955,824,652)),
(3,['pelvis'],(1000,970,1000,1145),(824,955,824,1100)),
(6,['swivelR','swivelL'],(912,766,912,417),(824,955,923,688)),
(7,['braceR','braceL'],(784,250,852,250),(824,683,873.5,685.5)),
(8,['clavOuterR','clavOuterL'],(923,255,990,255),(873.5,685.5,923,688)),
(9,['humerusR','humerusL'],(1125,260,1357,260),(923,688,1113,688)),
(10,['forearmR','forearmL'],(1075,410,1275,410),(1113,688,1283,688)),
(11,['fingerR','fingerL'],(1365,410,1493,410),(1283,688,1405,688)),
(12,['thumbR','thumbL'],(1368,495,1445,495),(1283,688,1368,688)),
(14,['hipR','hipL'],(624,744,624,1080),(824,955,787,1100)),
(15,['lumbar'],(624,550,624,607),(824,860,824,955)),
(16,['neck'],(526,606,526,663),(824,622,824,683)),
(17,['head'],(527,532,527,370),(824,622,824,468)),
(19,['lip'],(327,456,327,430),(824,540,824,514)),
(22,['femurR','femurL'],(820,1320,818,1697),(780,1100,661,1352)),
(23,['shinR','shinL'],(1050,1373,1030,1656),(661,1352,548,1650)),
(24,['footR','footL'],(1215,1404,1215,1550),(548,1650,369,1622)),
(2,['lumbar'],(1319,988,1319,961),(824,955,824,932)),
]
# Emergency red is never inferred from artwork or anti-aliasing.
tones=[t for t in json.loads((root/'src/data/booleanPalette.json').read_text()) if t['normalizable']]
palette=np.array([[int(t['hex'][i:i+2],16) for i in (1,3,5)] for t in tones],dtype=np.float32)
parts={}
for n in range(1,25):
 im=np.array(Image.open(root/f'assets/source/Parts.Puppyt/Front.Puppyt-{n}.png').convert('RGBA'))
 # Work on occupied bounds; keep original source coordinates in every path.
 ys,xs=np.where(im[:,:,3]>128); ox,oy=int(xs.min()),int(ys.min())
 im=im[oy:ys.max()+1,ox:xs.max()+1]
 rgb=im[:,:,:3].astype(np.float32); alpha=im[:,:,3]>128
 labels=np.argmin(((rgb[:,:,None,:]-palette[None,None,:,:])**2).sum(axis=3),axis=2)
 shapes=[]
 for color in range(len(palette)):
  mask=((labels==color)&alpha).astype('uint8')*255
  contours,hierarchy=cv2.findContours(mask,cv2.RETR_CCOMP,cv2.CHAIN_APPROX_SIMPLE,offset=(ox,oy))
  if hierarchy is None: continue
  for i,c in enumerate(contours):
   if hierarchy[0][i][3]!=-1 or cv2.contourArea(c)<2: continue
   x,y,w,h=cv2.boundingRect(c); area=cv2.contourArea(c); fill=tones[color]['hex']
   # Mark compact authored joint regions, including rings with contour holes.
   marker={'data-asset-joint': 'true', 'data-center-x': round(x+(w-1)/2,2),
           'data-center-y': round(y+(h-1)/2,2), 'data-joint-radius': round(max(w,h)/2,2)} if 4<=w<=85 and 4<=h<=85 and .65<w/h<1.5 else {}
   # Circle only compact isolated markers; preserve larger authored contours.
   if w<85 and h<85 and .82<w/h<1.22 and area/(w*h)>.64 and hierarchy[0][i][2]==-1:
    (cx,cy),r=cv2.minEnclosingCircle(c); shapes.append({'tag':'circle','attrs':{'cx':round(cx,2),'cy':round(cy,2),'r':round(math.sqrt(area/math.pi),2),'fill':fill,'data-tone':tones[color]['id'],**marker}});continue
   paths=[]; j=i
   while j!=-1:
    pts=cv2.approxPolyDP(contours[j],.65,True).reshape(-1,2)
    paths.append('M'+' L'.join(f'{x},{y}' for x,y in pts)+' Z')
    j=hierarchy[0][i][2] if j==i else hierarchy[0][j][0]
   shapes.append({'tag':'path','attrs':{'d':' '.join(paths),'fill':fill,'data-tone':tones[color]['id'],**marker,'fillRule':'evenodd'}})
 parts[n]=shapes
 out=root/'public/assets/puppyt';out.mkdir(parents=True,exist_ok=True)
 markup=[]
 for s in shapes:
  attrs=' '.join(f'{"fill-rule" if k=="fillRule" else k}="{v}"' for k,v in s['attrs'].items());markup.append(f'<{s["tag"]} {attrs}/>')
 (out/f'part-{n:02}.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 2740">'+''.join(markup)+'</svg>')
(root/'src/data/tracedAssetLibrary.json').write_text(json.dumps(parts,separators=(',',':'))+'\n')
result=[]
for n,owners,src,dst in entries:
 sx,sy,tx,ty=src; ax,ay,bx,by=dst
 den=(tx-sx)**2+(ty-sy)**2;a=((bx-ax)*(tx-sx)+(by-ay)*(ty-sy))/den;b=((by-ay)*(tx-sx)-(bx-ax)*(ty-sy))/den
 matrix=[a,b,-b,a,ax-a*sx+b*sy,ay-b*sx-a*sy]
 for owner in owners:result.append({'id':owner,'sourcePart':n,'registration':matrix,'shapes':parts[n]})
(root/'src/data/refinedCutout.json').write_text(json.dumps(result,separators=(',',':'))+'\n')
print('Traced 24 source assets; registered',len(result),'FK layers')
